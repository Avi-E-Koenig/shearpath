-- migrate:up

-- A split (Work Order Revision): a part group divided by integer quantity into new part groups at
-- the same location, when a work order revision changes how many it needs. Nothing moves: one
-- balanced ledger transaction takes the pieces off the old group's item and puts them on the new
-- groups' items, at the same location.
ALTER TABLE ledger.stock_txn DROP CONSTRAINT stock_txn_kind_check;
ALTER TABLE ledger.stock_txn ADD CONSTRAINT stock_txn_kind_check
  CHECK (kind IN ('opening', 'transfer', 'consume', 'produce', 'scrap', 'correction', 'split'));

-- The split is a run of its own, made from the group it divides, at the location the pieces are
-- (input and output alike). No operator reports it, so it has no production report. A group is
-- split once; its new groups trace to it.
ALTER TABLE production.run DROP CONSTRAINT run_operation_check;
ALTER TABLE production.run ADD CONSTRAINT run_operation_check CHECK (operation IN ('cut', 'fold', 'split'));
ALTER TABLE production.run DROP CONSTRAINT run_source_part_group_check;
ALTER TABLE production.run ADD CONSTRAINT run_source_part_group_check
  CHECK ((operation IN ('fold', 'split')) = (source_part_group_id IS NOT NULL));
CREATE UNIQUE INDEX run_one_split_per_part_group ON production.run (workspace_id, source_part_group_id) WHERE operation = 'split';

-- Surplus (Output Variance): parts beyond what their work order now needs, held for the planner's
-- decision and never credited to the order or sent on to its next step. They keep the order item
-- and work order they were made for.
-- A run still makes one group per work order, except a split, which makes one that continues and one
-- that is surplus.
ALTER TABLE production.part_group ADD COLUMN surplus boolean NOT NULL DEFAULT false;
ALTER TABLE production.part_group DROP CONSTRAINT part_group_workspace_id_run_id_work_order_id_key;
ALTER TABLE production.part_group ADD CONSTRAINT part_group_one_per_run_work_order_and_surplus UNIQUE (workspace_id, run_id, work_order_id, surplus);

-- Coordination: the station's acknowledgment of a work order revision (Revision Floor Notification),
-- and the planner's decision on surplus.
ALTER TABLE coordination.task DROP CONSTRAINT task_kind_check;
ALTER TABLE coordination.task ADD CONSTRAINT task_kind_check
  CHECK (kind IN ('order-revision-exception', 'revision-acknowledgment', 'surplus-decision'));
ALTER TABLE coordination.task DROP CONSTRAINT task_subject_type_check;
ALTER TABLE coordination.task ADD CONSTRAINT task_subject_type_check CHECK (subject_type IN ('order', 'work_order', 'part_group'));

-- migrate:down
-- Loses data: every acknowledgment and surplus task, every split run and the part groups it made,
-- and the surplus marks. Fails at the last step once anything was split: the ledger's split
-- transactions are append-only and stay, so the narrower kind check can't be restored. Restore from
-- the backup instead in that case.

DELETE FROM coordination.task WHERE kind <> 'order-revision-exception' OR subject_type <> 'order';
ALTER TABLE coordination.task DROP CONSTRAINT task_subject_type_check;
ALTER TABLE coordination.task ADD CONSTRAINT task_subject_type_check CHECK (subject_type = 'order');
ALTER TABLE coordination.task DROP CONSTRAINT task_kind_check;
ALTER TABLE coordination.task ADD CONSTRAINT task_kind_check CHECK (kind = 'order-revision-exception');

DELETE FROM production.lineage_link l USING production.part_group g, production.run r
  WHERE g.workspace_id = l.workspace_id AND g.id = l.part_group_id
    AND r.workspace_id = g.workspace_id AND r.id = g.run_id AND r.operation = 'split';
DELETE FROM production.part_group g USING production.run r
  WHERE r.workspace_id = g.workspace_id AND r.id = g.run_id AND r.operation = 'split';
DELETE FROM production.run WHERE operation = 'split';
ALTER TABLE production.part_group DROP CONSTRAINT part_group_one_per_run_work_order_and_surplus;
ALTER TABLE production.part_group ADD CONSTRAINT part_group_workspace_id_run_id_work_order_id_key UNIQUE (workspace_id, run_id, work_order_id);
ALTER TABLE production.part_group DROP COLUMN surplus;
DROP INDEX production.run_one_split_per_part_group;
ALTER TABLE production.run DROP CONSTRAINT run_source_part_group_check;
ALTER TABLE production.run ADD CONSTRAINT run_source_part_group_check CHECK ((operation = 'fold') = (source_part_group_id IS NOT NULL));
ALTER TABLE production.run DROP CONSTRAINT run_operation_check;
ALTER TABLE production.run ADD CONSTRAINT run_operation_check CHECK (operation IN ('cut', 'fold'));

ALTER TABLE ledger.stock_txn DROP CONSTRAINT stock_txn_kind_check;
ALTER TABLE ledger.stock_txn ADD CONSTRAINT stock_txn_kind_check
  CHECK (kind IN ('opening', 'transfer', 'consume', 'produce', 'scrap', 'correction'));
