-- migrate:up

-- The transactional outbox (ADR 0006). id is the event's identity, which consumers deduplicate by.
-- publication_seq is set by the outbox publisher after commit, and is the order consumers and
-- live replay read in. Events carry their payload's schema version (Contract Evolution).
CREATE TABLE platform.outbox_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  type text NOT NULL CHECK (type ~ '^[A-Z][A-Za-z]+$'),
  schema_version integer NOT NULL CHECK (schema_version > 0),
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  publication_seq bigint UNIQUE
);

-- Replay reads one workspace's events in publication order (ADR 0013); the publisher finds the
-- unnumbered ones.
CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event (workspace_id, publication_seq);
CREATE INDEX outbox_event_unnumbered ON platform.outbox_event (id) WHERE publication_seq IS NULL;

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.outbox_event FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON platform.outbox_event
  USING (workspace_id = platform.current_workspace_id());
-- The outbox publisher numbers every workspace's events, so its role sees them all (ADR 0020).
-- It may change nothing but publication_seq.
CREATE POLICY outbox_publisher ON platform.outbox_event TO shearpath_events USING (true);

GRANT INSERT ON platform.outbox_event TO shearpath_app;
GRANT SELECT, UPDATE (publication_seq) ON platform.outbox_event TO shearpath_events;
GRANT SELECT ON platform.outbox_event TO shearpath_readonly;

-- One row per command key (ADR 0012), written in the command's own unit of work, so racing
-- duplicates run once. A repeat with the same request hash gets the stored outcome back, a domain
-- refusal included; the same key with a different hash is refused.
CREATE TABLE platform.idempotency_key (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 255),
  request_hash text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('done', 'refused')),
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);

ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.idempotency_key FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON platform.idempotency_key
  USING (workspace_id = platform.current_workspace_id());

GRANT SELECT, INSERT ON platform.idempotency_key TO shearpath_app;
GRANT SELECT ON platform.idempotency_key TO shearpath_readonly;

-- migrate:down
-- Loses data: every outbox event and stored key. Unpublished events are lost, and repeated
-- commands would run again. Restore from the backup to keep them.

DROP TABLE platform.idempotency_key;
DROP TABLE platform.outbox_event;
