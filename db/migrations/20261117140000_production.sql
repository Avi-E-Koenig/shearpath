-- migrate:up

-- Production (architecture.md §3): runs, the reports that record them, the part groups they make,
-- the scrap they leave and where each part group came from. Nothing here is ever edited: a wrong
-- report is fixed by a correction in a later release. Cutting jobs, work orders and lots belong to
-- Planning and Inventory, so they are referenced by id only. Quantities live in the Stock Ledger;
-- each part group and scrap record names its ledger item. Every table has forced row-level
-- security (ADR 0015, ADR 0020).
CREATE SCHEMA production;
GRANT USAGE ON SCHEMA production TO shearpath_app, shearpath_readonly;

-- One actual execution of work at a station (Run). Release A cuts a cutting job once: its input is
-- consumed once, against this run.
CREATE TABLE production.run (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  operation text NOT NULL CHECK (operation IN ('cut')),
  cutting_job_id uuid NOT NULL,
  input_location_id uuid NOT NULL,
  output_location_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, input_location_id) REFERENCES ledger.location (workspace_id, id),
  FOREIGN KEY (workspace_id, output_location_id) REFERENCES ledger.location (workspace_id, id)
);
CREATE UNIQUE INDEX run_one_cut_per_cutting_job ON production.run (workspace_id, cutting_job_id) WHERE operation = 'cut';

-- The operator's record of a run: what was consumed and produced (Production report). The ledger
-- transactions it posted are named, so the report and its stock movements can be read together.
CREATE TABLE production.production_report (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  sheets_consumed integer NOT NULL CHECK (sheets_consumed > 0),
  consume_txn_id uuid NOT NULL,
  produce_txn_id uuid NOT NULL,
  scrap_txn_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, run_id),
  FOREIGN KEY (workspace_id, run_id) REFERENCES production.run (workspace_id, id),
  FOREIGN KEY (workspace_id, consume_txn_id) REFERENCES ledger.stock_txn (workspace_id, id),
  FOREIGN KEY (workspace_id, produce_txn_id) REFERENCES ledger.stock_txn (workspace_id, id),
  FOREIGN KEY (workspace_id, scrap_txn_id) REFERENCES ledger.stock_txn (workspace_id, id)
);

-- Parts of one order item, in one state, from one run, counted together (Part group). Its pieces
-- are the ledger item stock_item_id.
CREATE TABLE production.part_group (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  order_item_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('cut')),
  stock_item_id uuid NOT NULL,
  pieces integer NOT NULL CHECK (pieces > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, stock_item_id),
  UNIQUE (workspace_id, run_id, work_order_id),
  FOREIGN KEY (workspace_id, run_id) REFERENCES production.run (workspace_id, id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item (workspace_id, id)
);

-- What a run couldn't use, counted in strips and never added to parts or sheets (Scrap). Each
-- strip's size comes from the released layout; no weight is recorded (Scrap Record Shape).
CREATE TABLE production.scrap (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  stock_item_id uuid NOT NULL,
  strips integer NOT NULL CHECK (strips > 0),
  geometry jsonb NOT NULL CHECK (jsonb_typeof(geometry) = 'array' AND jsonb_array_length(geometry) = strips),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, run_id),
  UNIQUE (workspace_id, stock_item_id),
  FOREIGN KEY (workspace_id, run_id) REFERENCES production.run (workspace_id, id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item (workspace_id, id)
);

-- Where a part group came from: the raw lot a cut consumed, with the cutting job and layout it was
-- cut by (Lineage). Later operations link a part group to the one it was made from.
CREATE TABLE production.lineage_link (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  part_group_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('lot')),
  source_id uuid NOT NULL,
  cutting_job_id uuid NOT NULL,
  layout_candidate_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, part_group_id, source_kind, source_id),
  FOREIGN KEY (workspace_id, part_group_id) REFERENCES production.part_group (workspace_id, id)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'production.run', 'production.production_report', 'production.part_group', 'production.scrap', 'production.lineage_link'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %s USING (workspace_id = platform.current_workspace_id())', t);
    EXECUTE format('GRANT SELECT ON %s TO shearpath_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT ON %s TO shearpath_app', t);
  END LOOP;
END
$$;

-- migrate:down
-- Loses data: every run, production report, part group, scrap record and lineage link. The ledger
-- lines they posted stay. Restore from the backup to keep them.

DROP SCHEMA production CASCADE;
