-- Cluster bootstrap, run once per PostgreSQL cluster by the person who owns it, before any migration.
-- Roles are cluster-wide, so they live here, not in a migration: a migration's reverse runs in one
-- database and can't drop a role another database still uses (found by the round trip, #49).
-- Passwords are per environment and set separately.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_migrator') THEN
    CREATE ROLE shearpath_migrator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_app') THEN
    CREATE ROLE shearpath_app LOGIN NOBYPASSRLS;
  END IF;
  -- The events worker numbers and delivers every workspace's outbox events (#51).
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_events') THEN
    CREATE ROLE shearpath_events LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shearpath_readonly') THEN
    CREATE ROLE shearpath_readonly LOGIN NOBYPASSRLS;
  END IF;
END
$$;
