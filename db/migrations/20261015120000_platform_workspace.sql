-- migrate:up

-- Runs as shearpath_migrator, which owns what it creates (ADR 0020). The roles and the migrator's
-- CREATE grant come from db/bootstrap/.

-- deploy:check and the services' startup check read the applied set.
GRANT SELECT ON public.schema_migrations TO shearpath_app, shearpath_events, shearpath_readonly;

CREATE SCHEMA platform;
GRANT USAGE ON SCHEMA platform TO shearpath_app, shearpath_events, shearpath_readonly;

-- The transaction's workspace (ADR 0015), set by the unit of work with a transaction-local
-- set_config. Every policy and workspace_id default reads it here. No workspace set means NULL,
-- so no rows: current_setting(..., true) is NULL on a fresh connection but '' on one that has run
-- a transaction-local set_config before, hence nullif.
CREATE FUNCTION platform.current_workspace_id() RETURNS uuid
  LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.workspace_id', true), '')::uuid;

-- One row per workspace: the demo's, its replacements after a reset, and later a tenant in prod.
-- A retired workspace is refused with 409 workspace-retired (ADR 0015).
CREATE TABLE platform.workspace (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  fictional boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);

-- A session sees only its own workspace's row. With no WITH CHECK clause, USING also checks
-- inserted and updated rows.
ALTER TABLE platform.workspace ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.workspace FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON platform.workspace
  USING (id = platform.current_workspace_id());

GRANT SELECT ON platform.workspace TO shearpath_app, shearpath_readonly;

-- migrate:down
-- Loses data: every workspace row. Restore from the backup to keep them.

DROP SCHEMA platform CASCADE;
REVOKE SELECT ON public.schema_migrations FROM shearpath_app, shearpath_events, shearpath_readonly;
