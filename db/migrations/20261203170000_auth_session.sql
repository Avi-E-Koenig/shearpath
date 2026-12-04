-- migrate:up

-- Server-side sessions (ADR 0022, #177). The browser's cookie holds a random 256-bit token; only
-- its SHA-256 hash is stored here. A session holds one workspace, its user (none for a demo
-- visitor, until accounts exist), whether the device is shared, and when it was created, last used
-- and revoked. A demo reset leaves sessions where they are: a session on a retired workspace is
-- refused, then moved to the new demo workspace when the visitor rejoins through GET /session.
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO shearpath_app, shearpath_readonly;

CREATE TABLE auth.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  user_id uuid,
  workspace_id uuid NOT NULL REFERENCES platform.workspace (id),
  shared_device boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- The api finds a session before it knows the workspace, so the workspace policy can't guard this
-- table. Instead shearpath_app sees, creates and changes only the session whose token it holds: it
-- sets the token's hash for the transaction (app.session_token_hash, hex), and the policy matches
-- it. No query of the app's can list other sessions. Accounts (#179) move this table to its own role.
CREATE FUNCTION auth.presented_token_hash() RETURNS bytea
    LANGUAGE sql STABLE
    RETURN decode(NULLIF(current_setting('app.session_token_hash', true), ''), 'hex');

ALTER TABLE auth.session ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.session FORCE ROW LEVEL SECURITY;
CREATE POLICY presented_token ON auth.session TO shearpath_app
  USING (token_hash = auth.presented_token_hash()) WITH CHECK (token_hash = auth.presented_token_hash());
GRANT SELECT ON auth.session TO shearpath_readonly;
GRANT SELECT, INSERT ON auth.session TO shearpath_app;
GRANT UPDATE (workspace_id, last_used_at) ON auth.session TO shearpath_app;

-- migrate:down
-- Loses data: every session. Visitors get a new one on their next request.

DROP TABLE auth.session;
DROP FUNCTION auth.presented_token_hash();
DROP SCHEMA auth;
