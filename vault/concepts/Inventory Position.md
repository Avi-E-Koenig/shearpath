---
type: concept
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Inventory Position

Inventory is a **quantity of a defined item or lot at a typed [[Location]] in a condition**, optionally tied to an order and a container. A single global "stock" number cannot say where something is or whether it can be used.

- **On hand:** physical quantity at a location.
- **Free (usable):** usable on hand minus holds and active [[Reservation]] claims.

## Rules
- On hand by lot, location and condition reconciles from the opening movement and later signed movements in the [[Stock Ledger]].
- Issue and processing recheck eligibility and non-negative balances inside the transaction.
- Material in transit or at station input stays allocated to its operation; it never becomes free stock.
- The manager view keeps warehouse, station input, WIP output, scrap and finished goods separate and never combines them into one "available" figure.

## Related
- [[Material Lot]]
- [[Operational Metrics]]
