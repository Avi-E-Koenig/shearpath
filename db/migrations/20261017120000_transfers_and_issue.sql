-- migrate:up

-- Which context owns an item's stock. Inventory's lots move out of the warehouse only through
-- its issue against a reservation (architecture.md §4), so the ledger's own dispatch refuses
-- them. Items so far are all lots.
ALTER TABLE ledger.stock_item ADD COLUMN owner text NOT NULL DEFAULT 'inventory' CHECK (owner IN ('inventory', 'production'));
ALTER TABLE ledger.stock_item ALTER COLUMN owner DROP DEFAULT;

-- One physical move between two locations, confirmed by both sides (ADR 0003). Dispatch moves the
-- whole quantity to the transit location; each receipt moves its confirmed part on. Receipts may
-- total less than was dispatched, and the rest stays visibly in transit until a correction
-- resolves it, but never more.
CREATE TABLE ledger.transfer (
  workspace_id uuid NOT NULL DEFAULT platform.current_workspace_id(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  from_location_id uuid NOT NULL,
  transit_location_id uuid NOT NULL,
  to_location_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested', 'in_transit', 'partially_arrived', 'arrived')),
  received_quantity integer NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  requested_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  CHECK (received_quantity <= quantity),
  CHECK (from_location_id <> to_location_id),
  CHECK ((state = 'requested') = (dispatched_at IS NULL)),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item (workspace_id, id),
  FOREIGN KEY (workspace_id, from_location_id) REFERENCES ledger.location (workspace_id, id),
  FOREIGN KEY (workspace_id, transit_location_id) REFERENCES ledger.location (workspace_id, id),
  FOREIGN KEY (workspace_id, to_location_id) REFERENCES ledger.location (workspace_id, id)
);

-- The ledger transaction a dispatch or receipt posted, so every movement traces to its transfer.
ALTER TABLE ledger.stock_txn ADD COLUMN transfer_id uuid;
ALTER TABLE ledger.stock_txn
  ADD FOREIGN KEY (workspace_id, transfer_id) REFERENCES ledger.transfer (workspace_id, id);

-- An issued reservation names the transfer that took its sheets (Issue).
ALTER TABLE inventory.reservation ADD COLUMN transfer_id uuid;
ALTER TABLE inventory.reservation
  ADD FOREIGN KEY (workspace_id, transfer_id) REFERENCES ledger.transfer (workspace_id, id);
ALTER TABLE inventory.reservation ADD CHECK ((state = 'issued') = (transfer_id IS NOT NULL));

ALTER TABLE ledger.transfer ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger.transfer FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ledger.transfer USING (workspace_id = platform.current_workspace_id());

GRANT SELECT, INSERT ON ledger.transfer TO shearpath_app;
GRANT UPDATE (state, received_quantity, dispatched_at) ON ledger.transfer TO shearpath_app;
GRANT SELECT ON ledger.transfer TO shearpath_readonly;
GRANT UPDATE (transfer_id) ON inventory.reservation TO shearpath_app;

-- migrate:down
-- Loses data: every transfer, and the links from transactions and reservations to them. Restore
-- from the backup to keep them.

REVOKE UPDATE (transfer_id) ON inventory.reservation FROM shearpath_app;
ALTER TABLE inventory.reservation DROP COLUMN transfer_id;
ALTER TABLE ledger.stock_txn DROP COLUMN transfer_id;
DROP TABLE ledger.transfer;
ALTER TABLE ledger.stock_item DROP COLUMN owner;
