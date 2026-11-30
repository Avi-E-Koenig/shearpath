-- migrate:up

-- Ordering (architecture.md §3): orders imported from the upstream system, validated and decided
-- before any planning. Imports, their records and order items are never edited: a changed order
-- arrives as a new revision. Upstream ids are kept only in external_id_map. Every table holds
-- workspace data, so every one has forced row-level security (ADR 0015, ADR 0020).
CREATE SCHEMA ordering;
GRANT USAGE ON SCHEMA ordering TO shearpath_app, shearpath_readonly;

-- One delivery of orders from the upstream system (Import), with its counts by outcome.
CREATE TABLE ordering.import_batch (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  source_system text NOT NULL CHECK (length(source_system) BETWEEN 1 AND 64),
  transport text NOT NULL CHECK (transport IN ('api')),
  received_at timestamptz NOT NULL DEFAULT now(),
  imported_count integer NOT NULL CHECK (imported_count >= 0),
  duplicate_count integer NOT NULL CHECK (duplicate_count >= 0),
  rejected_count integer NOT NULL CHECK (rejected_count >= 0),
  PRIMARY KEY (workspace_id, id)
);

-- An order received from upstream (Order). It waits for the order approver, who accepts or
-- rejects it whole; per-line decisions come later (Order Approval).
CREATE TABLE ordering."order" (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  customer text NOT NULL CHECK (length(customer) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'accepted', 'rejected')),
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) BETWEEN 1 AND 500),
  CHECK ((status = 'pending_approval') = (decided_at IS NULL)),
  CHECK (decision_note IS NULL OR decided_at IS NOT NULL),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch (workspace_id, id)
);

-- What each record of an import came to, with the payload as received and its field errors,
-- so a failed attempt stays on record for audit (Order Import). An imported record may still
-- carry the errors of lines that were rejected on their own.
CREATE TABLE ordering.import_record (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  import_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  outcome text NOT NULL CHECK (outcome IN ('imported', 'duplicate', 'rejected')),
  order_id uuid,
  payload jsonb NOT NULL,
  errors jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(errors) = 'array'),
  CHECK ((outcome = 'rejected') = (order_id IS NULL)),
  CHECK (outcome <> 'rejected' OR errors <> '[]'),
  PRIMARY KEY (workspace_id, import_id, position),
  FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch (workspace_id, id),
  FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order" (workspace_id, id)
);

-- One revision of an order item: what to make and how many, dimensions in millimetres (Order
-- Item). order_item_id is the item's identity across revisions; release A has revision 1 only.
CREATE TABLE ordering.order_item_revision (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision integer NOT NULL CHECK (revision > 0),
  order_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  material text NOT NULL CHECK (length(material) BETWEEN 1 AND 100),
  thickness_mm numeric(6, 2) NOT NULL CHECK (thickness_mm > 0),
  width_mm numeric(7, 1) NOT NULL CHECK (width_mm > 0),
  length_mm numeric(7, 1) NOT NULL CHECK (length_mm > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  rotation_allowed boolean NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, order_item_id, revision),
  UNIQUE (workspace_id, order_id, position, revision),
  FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order" (workspace_id, id)
);

-- Upstream ids, apart from internal ones: which source order, line and revision became which
-- order or order item, through which import. A source key and revision maps once, so a reimport
-- of it is recognised as a duplicate whatever the transport.
CREATE TABLE ordering.external_id_map (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  source_system text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('order', 'order_item')),
  source_order_id text NOT NULL CHECK (length(source_order_id) BETWEEN 1 AND 64),
  source_line_id text CHECK (length(source_line_id) BETWEEN 1 AND 64),
  source_revision text NOT NULL CHECK (length(source_revision) BETWEEN 1 AND 64),
  internal_id uuid NOT NULL,
  import_id uuid NOT NULL,
  CHECK ((kind = 'order') = (source_line_id IS NULL)),
  UNIQUE NULLS NOT DISTINCT (workspace_id, source_system, kind, source_order_id, source_line_id, source_revision),
  FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch (workspace_id, id)
);
CREATE INDEX external_id_map_internal ON ordering.external_id_map (workspace_id, internal_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ordering.import_batch', 'ordering."order"', 'ordering.import_record', 'ordering.order_item_revision',
    'ordering.external_id_map'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %s USING (workspace_id = platform.current_workspace_id())', t);
    EXECUTE format('GRANT SELECT ON %s TO shearpath_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT ON %s TO shearpath_app', t);
  END LOOP;
END
$$;

-- An order's decision is the only change ever made to an imported row.
GRANT UPDATE (status, decided_at, decision_note) ON ordering."order" TO shearpath_app;

-- migrate:down
-- Loses data: every import, its records, every order, order item and upstream id mapping.
-- Restore from the backup to keep them.

DROP SCHEMA ordering CASCADE;
