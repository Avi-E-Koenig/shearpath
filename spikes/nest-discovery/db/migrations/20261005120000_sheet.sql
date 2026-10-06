-- migrate:up

-- The roles come from db/roles.sql, once per cluster.

-- deploy:check and the services' startup check read the applied set.
GRANT SELECT ON public.schema_migrations TO shearpath_app, shearpath_readonly;

CREATE SCHEMA inventory AUTHORIZATION shearpath_migrator;

SET LOCAL ROLE shearpath_migrator;

CREATE TABLE inventory.sheet (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  material text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (workspace_id, id)
);

ALTER TABLE inventory.sheet ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.sheet FORCE ROW LEVEL SECURITY;

-- No workspace set means no rows. current_setting(..., true) is NULL on a fresh
-- connection but '' on one that has run a transaction-local set_config, hence nullif.
-- With no WITH CHECK clause, USING also checks inserted and updated rows.
CREATE POLICY workspace_isolation ON inventory.sheet
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT USAGE ON SCHEMA inventory TO shearpath_app, shearpath_readonly;
GRANT SELECT ON inventory.sheet TO shearpath_app;
GRANT SELECT ON inventory.sheet TO shearpath_readonly;

RESET ROLE;

-- migrate:down
-- Loses data: dropping the schema drops every sheet. Restore from the backup to keep it.

DROP SCHEMA inventory CASCADE;
REVOKE SELECT ON public.schema_migrations FROM shearpath_app, shearpath_readonly;
