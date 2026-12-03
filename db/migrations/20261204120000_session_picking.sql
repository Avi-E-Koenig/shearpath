-- migrate:up

-- A signed-in account in several workspaces has a session with no workspace until it picks one
-- (#182): such a session can do nothing but pick. A demo session always has its workspace.
ALTER TABLE auth.session ALTER COLUMN workspace_id DROP NOT NULL;
ALTER TABLE auth.session
  ADD CONSTRAINT session_workspace_or_user CHECK (workspace_id IS NOT NULL OR user_id IS NOT NULL);

-- migrate:down

-- Sessions still picking a workspace can't be kept without one: they end, and their people sign in again.
DELETE FROM auth.session WHERE workspace_id IS NULL;
ALTER TABLE auth.session DROP CONSTRAINT session_workspace_or_user;
ALTER TABLE auth.session ALTER COLUMN workspace_id SET NOT NULL;
