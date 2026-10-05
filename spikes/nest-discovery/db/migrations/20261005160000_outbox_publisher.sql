-- migrate:up

-- The outbox publisher works across workspaces, so it connects as its own role with an explicit
-- policy on the outbox alone. shearpath_app still sees only the transaction's workspace.
GRANT SELECT ON public.schema_migrations TO shearpath_events;
GRANT USAGE ON SCHEMA platform TO shearpath_events;

SET LOCAL ROLE shearpath_migrator;

GRANT SELECT, UPDATE (publication_seq) ON platform.outbox_event TO shearpath_events;
CREATE POLICY outbox_publisher ON platform.outbox_event TO shearpath_events USING (true);

RESET ROLE;

-- migrate:down

SET LOCAL ROLE shearpath_migrator;
DROP POLICY outbox_publisher ON platform.outbox_event;
REVOKE SELECT, UPDATE (publication_seq) ON platform.outbox_event FROM shearpath_events;
RESET ROLE;

REVOKE USAGE ON SCHEMA platform FROM shearpath_events;
REVOKE SELECT ON public.schema_migrations FROM shearpath_events;
