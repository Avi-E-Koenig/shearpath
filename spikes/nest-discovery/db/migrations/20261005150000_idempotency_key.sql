-- migrate:up

SET LOCAL ROLE shearpath_migrator;

-- One row per command key (ADRs 0006, 0012): a repeat with the same request hash returns the
-- stored response, a different hash is refused. Written in the command's own transaction.
CREATE TABLE platform.idempotency_key (
  workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid,
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 255),
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);

ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.idempotency_key FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON platform.idempotency_key
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT ON platform.idempotency_key TO shearpath_app;
GRANT SELECT ON platform.idempotency_key TO shearpath_readonly;

RESET ROLE;

-- migrate:down
-- Loses data: every stored key, so repeats after the reverse would run again.

DROP TABLE platform.idempotency_key;
