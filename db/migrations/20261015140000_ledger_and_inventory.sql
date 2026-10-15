-- migrate:up

-- The stock ledger, the shared kernel (ADR 0001, ADR 0002): where stock is, how much, and how it
-- moved. Every table holds workspace data, so every one has forced row-level security, and every
-- key and foreign key leads with workspace_id (ADR 0015).
CREATE SCHEMA ledger;
CREATE SCHEMA inventory;
GRANT USAGE ON SCHEMA ledger, inventory TO shearpath_app, shearpath_readonly;

-- A named place that holds stock (Location). In transit is a real location (ADR 0003).
CREATE TABLE ledger.location (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (type IN (
    'warehouse', 'station_input', 'station_output', 'in_transit', 'remnant_storage', 'scrap', 'finished_goods'
  )),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, code)
);

-- Something the ledger counts, in exactly one unit, so quantities of different kinds are never
-- added together (Typed Quantity). Contexts own what an item is: Inventory's lots, Production's
-- part groups and scrap; the ledger knows only its unit.
CREATE TABLE ledger.stock_item (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  unit text NOT NULL CHECK (unit IN ('sheets', 'pieces', 'strips')),
  PRIMARY KEY (workspace_id, id)
);

-- One business transaction, whose lines post together.
CREATE TABLE ledger.stock_txn (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('opening', 'transfer', 'consume', 'produce', 'scrap', 'correction')),
  posted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

-- Signed movement lines. Append-only: no role may update or delete one (ADR 0002).
CREATE TABLE ledger.stock_line (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id bigint GENERATED ALWAYS AS IDENTITY,
  txn_id uuid NOT NULL,
  item_id uuid NOT NULL,
  location_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity <> 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, txn_id) REFERENCES ledger.stock_txn (workspace_id, id),
  FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item (workspace_id, id),
  FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location (workspace_id, id)
);
CREATE INDEX stock_line_txn ON ledger.stock_line (workspace_id, txn_id);

-- What each item holds at each location, written in the same transaction as the lines that change
-- it, so stock checks read current numbers (ADR 0011). It can be rebuilt from stock_line, and a
-- test checks that it matches. Never negative.
CREATE TABLE ledger.balance (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  item_id uuid NOT NULL,
  location_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (workspace_id, item_id, location_id),
  FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item (workspace_id, id),
  FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location (workspace_id, id)
);

-- A lot: interchangeable raw sheets received together, sharing one specification (Lot). Its
-- stock is the ledger item stock_item_id. on_hand is Inventory's usable count, kept with the
-- ledger in the same transaction; reserved is the stored total of its active reservations, the
-- backstop against over-reservation (ADR 0011).
CREATE TABLE inventory.lot (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  stock_item_id uuid NOT NULL,
  location_id uuid NOT NULL,
  material text NOT NULL CHECK (length(material) BETWEEN 1 AND 100),
  thickness_mm numeric(6, 2) NOT NULL CHECK (thickness_mm > 0),
  width_mm integer NOT NULL CHECK (width_mm > 0),
  length_mm integer NOT NULL CHECK (length_mm > 0),
  on_hand integer NOT NULL CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reserved <= on_hand),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, stock_item_id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item (workspace_id, id),
  FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location (workspace_id, id)
);

-- A claim on sheets of one lot for a cutting job (ADR 0004). Release A pins every claim to a lot;
-- claims on any matching lot come later, with their own typed reference. The cutting job lives in
-- Planning, whose tables arrive with the solve flow, so it has no foreign key yet.
CREATE TABLE inventory.reservation (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  lot_id uuid NOT NULL,
  cutting_job_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'issued', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK ((state = 'active') = (ended_at IS NULL)),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, lot_id) REFERENCES inventory.lot (workspace_id, id)
);
CREATE INDEX reservation_lot ON inventory.reservation (workspace_id, lot_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ledger.location', 'ledger.stock_item', 'ledger.stock_txn', 'ledger.stock_line', 'ledger.balance',
    'inventory.lot', 'inventory.reservation'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %s USING (workspace_id = platform.current_workspace_id())', t);
    EXECUTE format('GRANT SELECT ON %s TO shearpath_readonly', t);
  END LOOP;
END
$$;

-- shearpath_app: posting appends lines and moves balances; nothing posted is ever changed.
GRANT SELECT, INSERT ON ledger.location, ledger.stock_item, ledger.stock_txn, ledger.stock_line TO shearpath_app;
GRANT SELECT, INSERT, UPDATE (quantity) ON ledger.balance TO shearpath_app;
GRANT SELECT, INSERT, UPDATE (on_hand, reserved) ON inventory.lot TO shearpath_app;
GRANT SELECT, INSERT, UPDATE (state, ended_at) ON inventory.reservation TO shearpath_app;

-- migrate:down
-- Loses data: every location, ledger line, balance, lot and reservation. Restore from the backup
-- to keep them.

DROP SCHEMA inventory CASCADE;
DROP SCHEMA ledger CASCADE;
