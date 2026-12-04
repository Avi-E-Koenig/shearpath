-- migrate:up

-- Every workspace_id column has an index (ADR 0015): row-level security and per-workspace lookups,
-- such as revoking a member's sessions in one workspace (#184), filter on it.
CREATE INDEX session_workspace_id_idx ON auth.session (workspace_id);

-- migrate:down

DROP INDEX auth.session_workspace_id_idx;
