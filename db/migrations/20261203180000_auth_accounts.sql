-- migrate:up

-- Accounts and memberships (ADR 0022, #179), and sessions moving to their own role. Finding an
-- account or a session happens before any workspace is known, so shearpath_auth works across
-- workspaces in this schema and nowhere else: it has no grant on any business table (ADR 0020).
-- Nobody signs in yet (#180); the bootstrap command creates the first workspace and administrator.

-- A person's login, unique in the environment. Usernames are stored lowercase, so comparing them
-- is case-insensitive. No email is stored. The password hash is argon2id, in its PHC string form.
CREATE TABLE auth.account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  -- [$] rather than a bare dollar sign, which schema tools would read as the start of a dollar quote.
  password_hash text NOT NULL CHECK (password_hash ~ '^[$]argon2id[$]'),
  must_change_password boolean NOT NULL,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Whether no role appears twice. A function, because a check constraint can't hold a subquery.
CREATE FUNCTION auth.distinct_roles(roles text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT
    RETURN cardinality(roles) = (SELECT count(DISTINCT role) FROM unnest(roles) AS role);

-- An account's roles in one workspace: one or more of the five, each once.
CREATE TABLE auth.membership (
  account_id uuid NOT NULL REFERENCES auth.account (id),
  workspace_id uuid NOT NULL REFERENCES platform.workspace (id),
  roles text[] NOT NULL CHECK (
    cardinality(roles) BETWEEN 1 AND 5
    AND roles <@ ARRAY['planner', 'warehouse', 'operator', 'supervisor', 'administrator']
    AND auth.distinct_roles(roles)
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, workspace_id)
);
CREATE INDEX membership_workspace_id_idx ON auth.membership (workspace_id);

-- Sign-in attempts, for throttling (#181): by the username tried, whether or not it exists, and
-- the address. Pruned after a day.
CREATE TABLE auth.attempt (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username text NOT NULL CHECK (length(username) <= 200),
  address inet NOT NULL,
  succeeded boolean NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attempt_username_attempted_at_idx ON auth.attempt (username, attempted_at);
CREATE INDEX attempt_address_attempted_at_idx ON auth.attempt (address, attempted_at);

-- Row-level security: membership and session hold a workspace, so they force it, with one policy
-- that lets shearpath_auth across workspaces (as solver_queue does for shearpath_solver). account
-- and attempt hold no workspace: they are the environment's, not a workspace's data.
ALTER TABLE auth.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.membership FORCE ROW LEVEL SECURITY;
CREATE POLICY auth_service ON auth.membership TO shearpath_auth USING (true);
CREATE POLICY auth_service ON auth.session TO shearpath_auth USING (true);

GRANT USAGE ON SCHEMA auth TO shearpath_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.account, auth.membership, auth.session TO shearpath_auth;
GRANT SELECT, INSERT, DELETE ON auth.attempt TO shearpath_auth;
GRANT SELECT ON auth.account, auth.membership, auth.attempt TO shearpath_readonly;
-- The api's startup check reads which migrations are applied, on this pool too (ADR 0019).
GRANT SELECT ON public.schema_migrations TO shearpath_auth;

-- Sessions move from shearpath_app (#177) to shearpath_auth: the app keeps no access to this
-- schema, and with it loses the update of a session's workspace.
DROP POLICY presented_token ON auth.session;
DROP FUNCTION auth.presented_token_hash();
REVOKE SELECT, INSERT, UPDATE ON auth.session FROM shearpath_app;
REVOKE USAGE ON SCHEMA auth FROM shearpath_app;

-- migrate:down
-- Loses data: every account, membership and attempt. Sessions are kept, back with shearpath_app.

-- Granted again in their first order, so the schema's privileges read as they did.
REVOKE USAGE ON SCHEMA auth FROM shearpath_readonly;
GRANT USAGE ON SCHEMA auth TO shearpath_app, shearpath_readonly;
GRANT SELECT, INSERT ON auth.session TO shearpath_app;
GRANT UPDATE (workspace_id, last_used_at) ON auth.session TO shearpath_app;
CREATE FUNCTION auth.presented_token_hash() RETURNS bytea
    LANGUAGE sql STABLE
    RETURN decode(NULLIF(current_setting('app.session_token_hash', true), ''), 'hex');
CREATE POLICY presented_token ON auth.session TO shearpath_app
  USING (token_hash = auth.presented_token_hash()) WITH CHECK (token_hash = auth.presented_token_hash());
DROP POLICY auth_service ON auth.session;
REVOKE ALL ON auth.session FROM shearpath_auth;
REVOKE SELECT ON public.schema_migrations FROM shearpath_auth;
REVOKE USAGE ON SCHEMA auth FROM shearpath_auth;
DROP TABLE auth.attempt;
DROP TABLE auth.membership;
DROP FUNCTION auth.distinct_roles(text[]);
DROP TABLE auth.account;
