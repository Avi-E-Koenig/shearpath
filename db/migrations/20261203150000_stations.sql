-- migrate:up

-- Lets a table in another context require a location of one type through a foreign key: a station's
-- input and output (production.station). A location's id is already unique, so this refuses nothing new.
ALTER TABLE ledger.location ADD CONSTRAINT location_workspace_id_id_type_key UNIQUE (workspace_id, id, type);

-- A machine or work area (Station): one input location, one output location and the operations it
-- performs. The foreign keys include the location's type, so the input is always a station input and
-- the output a station output. A location has one type and each column is unique, so a location
-- belongs to at most one station. Locations don't know about stations.
CREATE TABLE production.station (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id() REFERENCES platform.workspace (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  input_location_id uuid NOT NULL,
  input_location_type text NOT NULL GENERATED ALWAYS AS ('station_input') STORED,
  output_location_id uuid NOT NULL,
  output_location_type text NOT NULL GENERATED ALWAYS AS ('station_output') STORED,
  -- A non-empty set, always written in this order, so no operation appears twice.
  operations text[] NOT NULL CHECK (operations IN (ARRAY['cut'], ARRAY['fold'], ARRAY['cut', 'fold'])),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, input_location_id),
  UNIQUE (workspace_id, output_location_id),
  FOREIGN KEY (workspace_id, input_location_id, input_location_type) REFERENCES ledger.location (workspace_id, id, type),
  FOREIGN KEY (workspace_id, output_location_id, output_location_type) REFERENCES ledger.location (workspace_id, id, type)
);

ALTER TABLE production.station ENABLE ROW LEVEL SECURITY;
ALTER TABLE production.station FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON production.station USING (workspace_id = platform.current_workspace_id());
GRANT SELECT ON production.station TO shearpath_readonly;
GRANT SELECT, INSERT ON production.station TO shearpath_app;

-- migrate:down
-- Loses data: every station. The seed adds the demo's again.

DROP TABLE production.station;
ALTER TABLE ledger.location DROP CONSTRAINT location_workspace_id_id_type_key;
