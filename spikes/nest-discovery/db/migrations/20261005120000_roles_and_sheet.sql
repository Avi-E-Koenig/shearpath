-- migrate:up

-- Roles are cluster-wide, so create them only when this cluster lacks them.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_migrator') THEN
    CREATE ROLE shearpath_migrator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_app') THEN
    CREATE ROLE shearpath_app LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_readonly') THEN
    CREATE ROLE shearpath_readonly LOGIN NOBYPASSRLS;
  END IF;
END
$$;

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
CREATE POLICY workspace_isolation ON inventory.sheet
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT USAGE ON SCHEMA inventory TO shearpath_app, shearpath_readonly;
GRANT SELECT, INSERT, UPDATE ON inventory.sheet TO shearpath_app;
GRANT SELECT ON inventory.sheet TO shearpath_readonly;

RESET ROLE;

-- migrate:down

DROP SCHEMA inventory CASCADE;
DROP ROLE shearpath_readonly;
DROP ROLE shearpath_app;
DROP ROLE shearpath_migrator;
