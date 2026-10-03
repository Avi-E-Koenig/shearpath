---
type: decision
subsystem: [production,inventory]
status: draft
release: A
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Scrap Record Shape

- **Decision:** Open. The observable shape of the demo's scrap record: one 1000 × 100 strip (the pinned solver layout, [ADR 0009](../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md)) with a classification, and whether strip weight is omitted or given an explicit source.
- **Date:** 2026-09-29
- **Rationale:** Scrap is a separate typed measure and must never be summed with sheets or pieces.
- **Affects:** [[Leftover Disposition]], [[Two-Order Guillotine Scenario]]
- **Revisit when:** before building the cut report.

## Conflicts
- [[Original Draft PRD]]'s leftover rules record scrap "with quantity and unit (for example measured/estimated weight)"; its own acceptance scenario and the [[First Demo PRD]] track scrap as a count of strips with geometry. Unresolved.
