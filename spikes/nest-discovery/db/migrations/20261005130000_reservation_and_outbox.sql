-- migrate:up

-- shearpath_migrator has no CREATE on the database, so the superuser creates schemas for it.
CREATE SCHEMA platform AUTHORIZATION shearpath_migrator;

SET LOCAL ROLE shearpath_migrator;

-- Reservations are claims on a sheet (ADR 0004): free quantity is the sheet's
-- quantity minus its reservations, so two racing reservations are a write skew
-- that only SERIALIZABLE catches (ADR 0011).
CREATE TABLE inventory.reservation (
  workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  sheet_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, sheet_id) REFERENCES inventory.sheet (workspace_id, id)
);

ALTER TABLE inventory.reservation ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.reservation FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON inventory.reservation
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT ON inventory.reservation TO shearpath_app;
GRANT SELECT ON inventory.reservation TO shearpath_readonly;

GRANT USAGE ON SCHEMA platform TO shearpath_app, shearpath_readonly;

-- The transactional outbox (ADR 0006). publication_seq is assigned after commit (#51).
CREATE TABLE platform.outbox_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  publication_seq bigint UNIQUE
);

-- Replay reads one workspace's events in publication order (ADR 0013).
CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event (workspace_id, publication_seq);

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.outbox_event FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON platform.outbox_event
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT INSERT ON platform.outbox_event TO shearpath_app;
GRANT SELECT ON platform.outbox_event TO shearpath_readonly;

RESET ROLE;

-- migrate:down
-- Loses data: every reservation and outbox event. Restore from the backup to keep them.

DROP SCHEMA platform CASCADE;
DROP TABLE inventory.reservation;
