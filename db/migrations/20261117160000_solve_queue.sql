-- migrate:up

-- The solve queue (ADR 0010): the api inserts a job in the same transaction as the request for it,
-- and solver workers claim the oldest one with FOR UPDATE SKIP LOCKED. Each claim issues a new
-- attempt token; renewing the lease and saving the result match the current token, so a worker
-- whose lease expired can do neither once another has claimed the job. The job snapshots what the
-- solver needs (the instance and the profile's cuts) when it is requested, so a solve never reads
-- live demand or stock.
CREATE TABLE planning.solve_job (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cutting_job_id uuid NOT NULL,
  instance jsonb NOT NULL CHECK (jsonb_typeof(instance) = 'object'),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL CHECK (max_attempts > 0),
  attempt_token uuid,
  lease_expires_at timestamptz,
  candidate_id uuid,
  stop_reason text CHECK (stop_reason IN ('finished', 'quiet-period', 'time-limit', 'memory-limit')),
  solver_commit text CHECK (solver_commit ~ '^[0-9a-f]{40}$'),
  failure text CHECK (length(failure) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK (attempts <= max_attempts),
  CHECK ((state = 'running') = (lease_expires_at IS NOT NULL)),
  CHECK (state <> 'running' OR attempt_token IS NOT NULL),
  CHECK ((state = 'done') = (candidate_id IS NOT NULL AND stop_reason IS NOT NULL AND solver_commit IS NOT NULL)),
  CHECK ((state = 'failed') = (failure IS NOT NULL)),
  CHECK ((state IN ('done', 'failed')) = (finished_at IS NOT NULL)),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job (workspace_id, id),
  FOREIGN KEY (workspace_id, cutting_job_id, candidate_id) REFERENCES planning.layout_candidate (workspace_id, cutting_job_id, id)
);
-- Claiming reads the open jobs oldest first, across workspaces, so this index alone doesn't lead
-- with workspace_id (ADR 0015), like the outbox publisher's index of unnumbered events.
CREATE INDEX solve_job_open ON planning.solve_job (created_at) WHERE state IN ('queued', 'running');
-- One open solve per cutting job: asking again while one runs is refused, not queued twice.
CREATE UNIQUE INDEX solve_job_one_open ON planning.solve_job (workspace_id, cutting_job_id) WHERE state IN ('queued', 'running');

ALTER TABLE planning.solve_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE planning.solve_job FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON planning.solve_job USING (workspace_id = platform.current_workspace_id());
-- solver-worker claims across workspaces, so its role sees the whole queue (ADR 0020). It may change
-- nothing but the queue columns.
CREATE POLICY solver_queue ON planning.solve_job TO shearpath_solver USING (true);

GRANT SELECT ON planning.solve_job TO shearpath_readonly;
GRANT SELECT, INSERT ON planning.solve_job TO shearpath_app;
GRANT USAGE ON SCHEMA planning TO shearpath_solver;
GRANT SELECT, UPDATE (state, attempts, attempt_token, lease_expires_at, candidate_id, stop_reason, solver_commit, failure, finished_at)
  ON planning.solve_job TO shearpath_solver;
-- The result is saved in the job's own workspace, under the tables' ordinary workspace policies.
-- It reads back the candidate id it inserts, and checks the cutting job is still a draft.
GRANT SELECT, INSERT ON planning.layout_candidate TO shearpath_solver;
GRANT SELECT (workspace_id, id, status) ON planning.cutting_job TO shearpath_solver;
GRANT USAGE ON SCHEMA platform TO shearpath_solver;
GRANT INSERT ON platform.outbox_event TO shearpath_solver;
-- The startup check reads the applied migrations (ADR 0019).
GRANT SELECT ON public.schema_migrations TO shearpath_solver;

-- migrate:down
-- Loses data: every solve job, queued, running or finished, and its settings and outcome. The
-- candidates they produced stay. Restore from the backup to keep the jobs.

REVOKE SELECT ON public.schema_migrations FROM shearpath_solver;
REVOKE INSERT ON platform.outbox_event FROM shearpath_solver;
REVOKE USAGE ON SCHEMA platform FROM shearpath_solver;
REVOKE SELECT (workspace_id, id, status) ON planning.cutting_job FROM shearpath_solver;
REVOKE SELECT, INSERT ON planning.layout_candidate FROM shearpath_solver;
DROP TABLE planning.solve_job;
REVOKE USAGE ON SCHEMA planning FROM shearpath_solver;
