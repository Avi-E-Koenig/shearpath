-- migrate:up

-- The planner's decision on a surplus part group (Output Variance). Release B has one disposition:
-- keep as general stock, which takes the parts out of their order's demand without moving them.
-- The group keeps its order item and work order (what it was originally made for) and its lineage;
-- the decision is a record of its own, once per group, and the cut report is never touched.
CREATE TABLE production.surplus_disposition (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  part_group_id uuid NOT NULL,
  disposition text NOT NULL CHECK (disposition IN ('general_stock')),
  decided_by_role text NOT NULL CHECK (decided_by_role = 'planner'),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, part_group_id),
  FOREIGN KEY (workspace_id, part_group_id) REFERENCES production.part_group (workspace_id, id)
);

ALTER TABLE production.surplus_disposition ENABLE ROW LEVEL SECURITY;
ALTER TABLE production.surplus_disposition FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON production.surplus_disposition USING (workspace_id = platform.current_workspace_id());
GRANT SELECT ON production.surplus_disposition TO shearpath_readonly;
GRANT SELECT, INSERT ON production.surplus_disposition TO shearpath_app;

-- migrate:down
-- Loses data: every surplus decision; the surplus groups go back to awaiting one.

DROP TABLE production.surplus_disposition;
