-- migrate:up

-- Planning (architecture.md §3): cutting profiles, the work orders a cutting job serves, its
-- layout candidates and the release. Profiles, work orders and candidates are never edited: a change
-- is a new revision. Orders and lots belong to Ordering and Inventory, so they are referenced by id
-- only and read through those contexts' published APIs. Every table holds workspace data, so every
-- one has forced row-level security (ADR 0015, ADR 0020). The solve queue arrives with the live
-- solve (#34, PR 4).
CREATE SCHEMA planning;
GRANT USAGE ON SCHEMA planning TO shearpath_app, shearpath_readonly;

-- One revision of a cutting profile: the machine constraints a layout must respect (Cutting
-- Profile). A job snapshots the revision it uses.
CREATE TABLE planning.cutting_profile_revision (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cutting_profile_id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision integer NOT NULL CHECK (revision > 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  kerf_mm numeric(5, 2) NOT NULL CHECK (kerf_mm >= 0),
  edge_trim_mm numeric(6, 2) NOT NULL CHECK (edge_trim_mm >= 0),
  stages integer NOT NULL CHECK (stages BETWEEN 1 AND 10),
  first_cut text NOT NULL CHECK (first_cut IN ('any', 'vertical', 'horizontal')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, cutting_profile_id, revision)
);

-- One layout cut from reserved sheets of one lot, for one or more work orders (Cutting Job). It is
-- a draft until the planner releases a candidate; then its sheets are reserved in a transaction of
-- their own (architecture.md §4). A refused reservation is kept, and the job awaits one.
CREATE TABLE planning.cutting_job (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cutting_profile_revision_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_candidate_id uuid,
  released_at timestamptz,
  reservation_id uuid,
  reservation_refusal jsonb CHECK (jsonb_typeof(reservation_refusal) = 'object'),
  CHECK ((status = 'released') = (released_at IS NOT NULL)),
  CHECK ((status = 'released') = (released_candidate_id IS NOT NULL)),
  CHECK (reservation_id IS NULL OR status = 'released'),
  CHECK (reservation_id IS NULL OR reservation_refusal IS NULL),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, cutting_profile_revision_id) REFERENCES planning.cutting_profile_revision (workspace_id, id)
);

-- One revision of a work order: a quantity of one order item through its route (Work Order).
-- Release A plans each order item whole, through one cutting job, at revision 1.
CREATE TABLE planning.work_order_revision (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision integer NOT NULL CHECK (revision > 0),
  cutting_job_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  order_item_id uuid NOT NULL,
  order_item_revision integer NOT NULL CHECK (order_item_revision > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'released' CHECK (status IN ('released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, work_order_id, revision),
  UNIQUE (workspace_id, cutting_job_id, position, revision),
  FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job (workspace_id, id)
);
CREATE INDEX work_order_revision_order_item ON planning.work_order_revision (workspace_id, order_item_id);

-- The ordered operations of a work order revision (Route).
CREATE TABLE planning.route_step (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  work_order_revision_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  operation text NOT NULL CHECK (operation IN ('cut', 'fold')),
  PRIMARY KEY (workspace_id, work_order_revision_id, position),
  FOREIGN KEY (workspace_id, work_order_revision_id) REFERENCES planning.work_order_revision (workspace_id, id)
);

-- A validated layout proposed for a cutting job (Layout Candidate): precomputed for the demo, or
-- from a live solve. The certificate is kept as the solver gave it, in the job's item order; the
-- layout is what validation read from it, with order item ids.
CREATE TABLE planning.layout_candidate (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cutting_job_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('precomputed', 'solver')),
  solver_commit text NOT NULL CHECK (solver_commit ~ '^[0-9a-f]{40}$'),
  certificate jsonb NOT NULL,
  layout jsonb NOT NULL,
  sheets integer NOT NULL CHECK (sheets > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, cutting_job_id, id),
  FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job (workspace_id, id)
);

-- A released job names one of its own candidates.
ALTER TABLE planning.cutting_job
  ADD FOREIGN KEY (workspace_id, id, released_candidate_id) REFERENCES planning.layout_candidate (workspace_id, cutting_job_id, id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'planning.cutting_profile_revision', 'planning.cutting_job', 'planning.work_order_revision', 'planning.route_step',
    'planning.layout_candidate'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %s USING (workspace_id = platform.current_workspace_id())', t);
    EXECUTE format('GRANT SELECT ON %s TO shearpath_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT ON %s TO shearpath_app', t);
  END LOOP;
END
$$;

-- A job's release and its reservation are the only changes ever made to a planning row.
GRANT UPDATE (status, released_candidate_id, released_at, reservation_id, reservation_refusal) ON planning.cutting_job TO shearpath_app;

-- migrate:down
-- Loses data: every cutting profile, cutting job, work order, route and layout candidate. Restore
-- from the backup to keep them.

DROP SCHEMA planning CASCADE;
