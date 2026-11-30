-- migrate:up

-- Order revisions (Order Import, Mid-Production Change Story): a changed upstream order arrives as
-- a new revision of the order it maps to, never as an edit. It waits for the order approver with
-- its proposed items as validated; only an accepted revision writes order item revisions, so
-- planning never sees a proposal. Revision 1 is the order itself; this table holds revisions 2 and
-- up, at most one of them pending at a time.
CREATE TABLE ordering.order_revision (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  order_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 1),
  import_id uuid NOT NULL,
  source_revision text NOT NULL CHECK (length(source_revision) BETWEEN 1 AND 64),
  -- The proposed items, as validated: [{ orderItemId, sourceLineId, position, material, thicknessMm,
  -- widthMm, lengthMm, quantity, rotationAllowed, previousQuantity }].
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND items <> '[]'),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'accepted', 'rejected')),
  received_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) BETWEEN 1 AND 500),
  CHECK ((status = 'pending_approval') = (decided_at IS NULL)),
  CHECK (decision_note IS NULL OR decided_at IS NOT NULL),
  PRIMARY KEY (workspace_id, order_id, revision),
  FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order" (workspace_id, id),
  FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch (workspace_id, id)
);
CREATE UNIQUE INDEX order_revision_one_pending ON ordering.order_revision (workspace_id, order_id)
  WHERE status = 'pending_approval';

ALTER TABLE ordering.order_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE ordering.order_revision FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ordering.order_revision USING (workspace_id = platform.current_workspace_id());
GRANT SELECT ON ordering.order_revision TO shearpath_readonly;
GRANT SELECT, INSERT ON ordering.order_revision TO shearpath_app;

-- Coordination (architecture.md §3): getting the right person to act next. An alert informs a role,
-- at one station or all of them, with nothing to claim or resolve; it stays as history. Written by
-- the command that raises it, in its transaction, so an alert exists if and only if its cause does.
CREATE SCHEMA coordination;
GRANT USAGE ON SCHEMA coordination TO shearpath_app, shearpath_readonly;

CREATE TABLE coordination.notification (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('planner', 'warehouse', 'operator', 'supervisor')),
  -- The station it is for, a location of the plant; null for the role wherever it works.
  station_id uuid,
  kind text NOT NULL CHECK (kind IN ('order-revision-pending')),
  subject_type text NOT NULL CHECK (subject_type IN ('order')),
  subject_id uuid NOT NULL,
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  raised_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX notification_inbox ON coordination.notification (workspace_id, role, raised_at);

ALTER TABLE coordination.notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE coordination.notification FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON coordination.notification USING (workspace_id = platform.current_workspace_id());
GRANT SELECT ON coordination.notification TO shearpath_readonly;
GRANT SELECT, INSERT ON coordination.notification TO shearpath_app;

-- migrate:down
-- Loses data: every order revision received and every alert raised. Restore from the backup to keep them.

DROP SCHEMA coordination CASCADE;
DROP TABLE ordering.order_revision;
