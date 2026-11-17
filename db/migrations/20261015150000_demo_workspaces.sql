-- migrate:up

-- The demo's workspaces (ADR 0015). A visitor's session is pinned to the current demo workspace:
-- the newest fictional one not yet retired. Finding it means reading across workspaces, so
-- shearpath_app may see active fictional workspaces whatever the transaction's workspace is.
-- They are public demo data; every real workspace stays visible only to itself. Permissive
-- policies combine with OR, so workspace_isolation still applies to everything else.
CREATE POLICY demo_visible ON platform.workspace FOR SELECT TO shearpath_app
  USING (fictional AND retired_at IS NULL);

-- The seed creates the demo workspace, and the staging reset will create its replacements. A
-- new workspace is inserted inside a transaction scoped to its own id, so workspace_isolation
-- admits it.
GRANT INSERT ON platform.workspace TO shearpath_app;

-- migrate:down

REVOKE INSERT ON platform.workspace FROM shearpath_app;
DROP POLICY demo_visible ON platform.workspace;
