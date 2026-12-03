-- Cluster bootstrap, part 1: the roles (ADR 0020). Run once per PostgreSQL cluster by the person who
-- owns it, before any migration, as the superuser. Roles are cluster-wide, so they live here, not in
-- a migration: a migration's reverse runs in one database and can't drop a role another database
-- still uses. Safe to run again. Passwords are per environment and set by scripts/db-bootstrap.sh.
DO $$
BEGIN
  -- Owns every schema. Its password stays with the person running migrations (ADR 0019).
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_migrator') THEN
    CREATE ROLE shearpath_migrator LOGIN NOBYPASSRLS;
  END IF;
  -- api and the events consumers that write workspace data.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_app') THEN
    CREATE ROLE shearpath_app LOGIN NOBYPASSRLS;
  END IF;
  -- The events outbox publisher and live sender, which work across workspaces.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_events') THEN
    CREATE ROLE shearpath_events LOGIN NOBYPASSRLS;
  END IF;
  -- solver-worker, which claims solve jobs across workspaces and saves results in the job's own.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_solver') THEN
    CREATE ROLE shearpath_solver LOGIN NOBYPASSRLS;
  END IF;
  -- api's sign-in, session lookup and account management: the auth schema only (ADR 0022).
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_auth') THEN
    CREATE ROLE shearpath_auth LOGIN NOBYPASSRLS;
  END IF;
  -- deploy:check, smoke checks and ad-hoc queries.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_readonly') THEN
    CREATE ROLE shearpath_readonly LOGIN NOBYPASSRLS;
  END IF;
END
$$;
