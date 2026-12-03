-- Cluster bootstrap, part 2: one database's grants (ADR 0020). Run as the superuser, connected to
-- the environment's database, after roles.sql and before its first migration. Safe to run again.
-- With these grants every migration runs as shearpath_migrator, schemas included, with no
-- superuser in the migration path (ADR 0019).
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO shearpath_migrator', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO shearpath_app, shearpath_events, shearpath_solver, shearpath_auth, shearpath_readonly', current_database());
END
$$;

-- dbmate keeps its applied set in public.schema_migrations, which the migrator creates.
GRANT CREATE ON SCHEMA public TO shearpath_migrator;
