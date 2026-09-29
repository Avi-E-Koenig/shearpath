---
type: concept
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Traceability Granularity

A trace can only claim what was physically observed. The system answers "which material, from where, through which layout, became which items for which orders?" at the resolution actually captured, and says which resolution that is.

## Rules
- Per-sheet reports support sheet-to-output trace; grouped reports support run-level trace with source-lot contribution lines only.
- When pieces from different sheets or lots mix before counting, lineage is **composite**; never assert a sheet-to-piece mapping that wasn't captured.
- Counted groups trace as groups; no fabricated piece-to-piece journey.
- Consolidated lots trace to all parents, without piece-level attribution.
- Every output line links to its run and its input lines.

## Related
- [[Handling Unit]]
- [[Production Report]]
- [[Material Usage Allocation]]
