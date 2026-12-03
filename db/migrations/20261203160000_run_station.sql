-- migrate:up

-- The station a run happened at (Run). The run keeps both locations too, so history stays correct if
-- a station's locations change later. A split happens at no station.
ALTER TABLE production.run ADD COLUMN station_id uuid;
ALTER TABLE production.run ADD FOREIGN KEY (workspace_id, station_id) REFERENCES production.station (workspace_id, id);
-- NOT VALID: cuts and folds from before stations keep none, and every new row is checked.
ALTER TABLE production.run ADD CONSTRAINT run_station_check CHECK ((operation = 'split') = (station_id IS NULL)) NOT VALID;

-- migrate:down
-- Loses data: which station each run happened at. Its locations stay. ProductionReported v3 events
-- stay in the outbox, unreadable to code without v3.

ALTER TABLE production.run DROP CONSTRAINT run_station_check;
ALTER TABLE production.run DROP COLUMN station_id;
