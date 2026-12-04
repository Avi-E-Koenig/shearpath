-- migrate:up

-- Administrators' changes to members (#184) are outbox events in the workspace, recorded in the
-- same transaction as the change, which runs as shearpath_auth. So shearpath_auth may insert outbox
-- events, under the outbox's workspace_isolation policy like shearpath_app: only into the workspace
-- its transaction is scoped to. It may not read, number or change them.
GRANT USAGE ON SCHEMA platform TO shearpath_auth;
GRANT INSERT ON platform.outbox_event TO shearpath_auth;

-- migrate:down

REVOKE INSERT ON platform.outbox_event FROM shearpath_auth;
REVOKE USAGE ON SCHEMA platform FROM shearpath_auth;
