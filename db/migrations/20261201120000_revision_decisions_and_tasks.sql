-- migrate:up

-- The order approver's decision on a revision is the only change ever made to it (Order Approval).
GRANT UPDATE (status, decided_at, decision_note) ON ordering.order_revision TO shearpath_app;

-- A task (Task Claims and Handoff): an action a role must take, at one station or all of them,
-- claimed by one person before acting and resolved by doing it. Without accounts, the claimant is
-- the demo role's fictional person (ADR 0007). Written by the command that raises it, in its
-- transaction; at most one unresolved task of a kind per subject, so a retry can't raise it twice.
CREATE TABLE coordination.task (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('planner', 'warehouse', 'operator', 'supervisor')),
  station_id uuid,
  kind text NOT NULL CHECK (kind IN ('order-revision-exception')),
  subject_type text NOT NULL CHECK (subject_type IN ('order')),
  subject_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'claimed', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_by_role text CHECK (claimed_by_role IN ('planner', 'warehouse', 'operator', 'supervisor')),
  claimed_by_name text CHECK (length(claimed_by_name) BETWEEN 1 AND 100),
  claimed_at timestamptz,
  resolved_at timestamptz,
  resolution text CHECK (length(resolution) BETWEEN 1 AND 500),
  CHECK ((state = 'open') = (claimed_at IS NULL)),
  CHECK ((claimed_at IS NULL) = (claimed_by_role IS NULL) AND (claimed_at IS NULL) = (claimed_by_name IS NULL)),
  CHECK ((state = 'resolved') = (resolved_at IS NOT NULL)),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL)),
  PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX task_one_unresolved ON coordination.task (workspace_id, kind, subject_type, subject_id)
  WHERE state <> 'resolved';
CREATE INDEX task_inbox ON coordination.task (workspace_id, role, created_at);

ALTER TABLE coordination.task ENABLE ROW LEVEL SECURITY;
ALTER TABLE coordination.task FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON coordination.task USING (workspace_id = platform.current_workspace_id());
GRANT SELECT ON coordination.task TO shearpath_readonly;
GRANT SELECT, INSERT ON coordination.task TO shearpath_app;
-- Claiming and resolving are the only changes ever made to a task.
GRANT UPDATE (state, claimed_by_role, claimed_by_name, claimed_at, resolved_at, resolution) ON coordination.task TO shearpath_app;

-- migrate:down
-- Loses data: every task and its claim. Restore from the backup to keep them. Revision decisions stay.

DROP TABLE coordination.task;
REVOKE UPDATE (status, decided_at, decision_note) ON ordering.order_revision FROM shearpath_app;
