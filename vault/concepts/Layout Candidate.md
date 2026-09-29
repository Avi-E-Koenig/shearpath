---
type: concept
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Layout Candidate

A proposed cutting layout from the [[Solver Adapter]], shown with sheet usage, placed item and order counts, utilization, estimated scrap and potential remnants. A proposal only; it can't change stock or orders.

Flow: solver run → candidates → planner release → reservation → issue → station report of actuals.

## Optimization policy
1. Selected demand is a **hard constraint**. A candidate missing required items is marked incomplete and can't be released as a complete job; a best partial result is shown as a planning exception.
2. Then **least raw material consumed**.
3. Then **least non-reusable scrap**. Potential remnants are shown separately, not counted as waste.

The comparison shows sheets and sources used, material basis, part area, kerf/trim loss, remnant area, scrap, fulfillment counts and runtime, and explains why a candidate ranks higher.

## Rules
- The planner marks each leftover as expected remnant or expected scrap; solver suggestions are advisory and no fixed threshold decides. Leftover value stays provisional until then.
- Actual remnants and scrap come only from the operator's report, which may differ from the plan; the difference is visible to the planner.
- In the first demo the planner reviews visually, changes inputs and regenerates. Manual drag editing with cut-tree validation comes later; candidate history is kept, and edits would create a new revision linked to the original.

## Related
- [[Cutting Job]]
- [[Layout Optimization Objective]]
