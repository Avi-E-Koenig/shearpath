-- migrate:up

-- The demo reset (ADR 0015): it seeds a new workspace, then retires the old one in that old
-- workspace's own transaction, as shearpath_app. The workspace policy already limits the update to
-- the transaction's workspace; the grant allows only the retirement.
GRANT UPDATE (retired_at) ON platform.workspace TO shearpath_app;

-- Solver workers skip queued solves of a retired workspace, which nothing reads any more. They
-- claim across workspaces, so they see whether each workspace is retired, and nothing else of it.
GRANT SELECT (id, retired_at) ON platform.workspace TO shearpath_solver;
CREATE POLICY solver_retired ON platform.workspace FOR SELECT TO shearpath_solver USING (true);

-- migrate:down
-- Loses no data: retired workspaces stay retired.

DROP POLICY solver_retired ON platform.workspace;
REVOKE SELECT (id, retired_at) ON platform.workspace FROM shearpath_solver;
REVOKE UPDATE (retired_at) ON platform.workspace FROM shearpath_app;
