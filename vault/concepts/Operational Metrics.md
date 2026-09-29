---
type: concept
subsystem: [production, inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Operational Metrics

Definitions behind the manager and supervisor views. All figures are projections from recorded events and movements, never hand-edited.

- **Finished:** accepted good quantity reaching the final route output, excluding corrected or reversed reports.
- **WIP:** produced intermediate quantity still at station input or output, grouped by item and route step. Never presented as finished.
- **Issued vs consumed:** issued = warehouse-to-station transfers; consumed = station-input deduction at processing. Separate figures.
- **On hand by lot and location:** opening plus later signed movements.
- **Current shift:** uses a configured 06:00 boundary, not midnight.
- **Live:** a few seconds after commit, not machine telemetry. A second browser converges without manual entry.

## Rules
- Every number links to its source lots and events.
- Historical views (daily output by station and product) come from the same events and give consistent totals across filters.

## Related
- [[Inventory Position]]
- [[Demo Experience]]
