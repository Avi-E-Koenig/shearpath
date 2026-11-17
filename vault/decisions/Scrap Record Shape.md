---
type: decision
subsystem: [production,inventory]
status: accepted
release: A
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]"]
updated: 2026-11-17
---
# Scrap Record Shape

- **Decision:** Scrap is counted in strips in the Stock Ledger, and Production stores each strip's size, taken from the released layout's offcuts. No weight is recorded, because the demo has no source for one. The demo's cut leaves one 1000 × 100 mm strip (the pinned solver layout, [ADR 0009](../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md)).
- **Date:** 2026-11-17 (opened 2026-09-29)
- **Rationale:** Scrap is a separate typed measure and must never be summed with sheets or pieces.
- **Affects:** [[Leftover Disposition]], [[Two-Order Guillotine Scenario]]
- **Revisit when:** a plant needs scrap weight, for example for recycling credit; it then needs a stated source (measured or estimated).

## Conflicts
- [[Original Draft PRD]]'s leftover rules record scrap "with quantity and unit (for example measured/estimated weight)"; its own acceptance scenario and the [[First Demo PRD]] track scrap as a count of strips with geometry. Resolved: strips with geometry, see above.
