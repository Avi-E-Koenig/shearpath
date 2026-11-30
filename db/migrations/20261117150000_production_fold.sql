-- migrate:up

-- Folding (demo step 6): a fold run takes one cut part group at the folding station and makes a new,
-- folded part group from it (Part group: one state, one run). The fold's report consumes no sheets,
-- so the report's lot and sheet count belong to cuts only. The folded group traces to the cut group it
-- was made from, and through it to the lot.

ALTER TABLE production.run DROP CONSTRAINT run_operation_check;
ALTER TABLE production.run ADD CONSTRAINT run_operation_check CHECK (operation IN ('cut', 'fold'));
ALTER TABLE production.run ADD COLUMN source_part_group_id uuid;
ALTER TABLE production.run ADD CONSTRAINT run_source_part_group_check CHECK ((operation = 'fold') = (source_part_group_id IS NOT NULL));
ALTER TABLE production.run
  ADD FOREIGN KEY (workspace_id, source_part_group_id) REFERENCES production.part_group (workspace_id, id);
-- A part group is folded once.
CREATE UNIQUE INDEX run_one_fold_per_part_group ON production.run (workspace_id, source_part_group_id) WHERE operation = 'fold';

ALTER TABLE production.production_report ALTER COLUMN lot_id DROP NOT NULL;
ALTER TABLE production.production_report ALTER COLUMN sheets_consumed DROP NOT NULL;
ALTER TABLE production.production_report ADD CONSTRAINT production_report_cut_check CHECK ((lot_id IS NULL) = (sheets_consumed IS NULL));

ALTER TABLE production.part_group DROP CONSTRAINT part_group_state_check;
ALTER TABLE production.part_group ADD CONSTRAINT part_group_state_check CHECK (state IN ('cut', 'folded'));

ALTER TABLE production.lineage_link DROP CONSTRAINT lineage_link_source_kind_check;
ALTER TABLE production.lineage_link ADD CONSTRAINT lineage_link_source_kind_check CHECK (source_kind IN ('lot', 'part_group'));

-- migrate:down
-- Loses data: every fold run, its report, the folded part groups and their lineage links. The ledger
-- lines they posted stay, so folded pieces keep balances no part group names, and ProductionReported
-- v2 events (cuts reported since this migration too) stay in the outbox, unreadable to code without
-- v2. Restore from the backup rather than roll back once anything has been reported.

DELETE FROM production.lineage_link WHERE source_kind = 'part_group';
DELETE FROM production.part_group WHERE state = 'folded';
DELETE FROM production.production_report r USING production.run u
  WHERE u.workspace_id = r.workspace_id AND u.id = r.run_id AND u.operation = 'fold';
DELETE FROM production.run WHERE operation = 'fold';
ALTER TABLE production.lineage_link DROP CONSTRAINT lineage_link_source_kind_check;
ALTER TABLE production.lineage_link ADD CONSTRAINT lineage_link_source_kind_check CHECK (source_kind IN ('lot'));
ALTER TABLE production.part_group DROP CONSTRAINT part_group_state_check;
ALTER TABLE production.part_group ADD CONSTRAINT part_group_state_check CHECK (state IN ('cut'));
ALTER TABLE production.production_report DROP CONSTRAINT production_report_cut_check;
ALTER TABLE production.production_report ALTER COLUMN sheets_consumed SET NOT NULL;
ALTER TABLE production.production_report ALTER COLUMN lot_id SET NOT NULL;
DROP INDEX production.run_one_fold_per_part_group;
ALTER TABLE production.run DROP CONSTRAINT run_source_part_group_check;
ALTER TABLE production.run DROP COLUMN source_part_group_id;
ALTER TABLE production.run DROP CONSTRAINT run_operation_check;
ALTER TABLE production.run ADD CONSTRAINT run_operation_check CHECK (operation IN ('cut'));
