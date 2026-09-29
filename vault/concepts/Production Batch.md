---
type: concept
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Production Batch

A unit-quantity slice of an order line with its own plan revision, route, layout and material.

## Rules
- The planner may split a line (for example 100 units into a batch of 40 and an unplanned 60) and reserve input for one batch at a time. Only the starting batch needs its [[Reservation]].
- Separate batches of the same line may use different approved layouts and lots; per-batch lineage is preserved.
- Planned quantities across active batches can't exceed the line's remaining demand unless overproduction is explicitly approved.
- A batch can progress partly through its route while the rest waits at another stage.

## Related
- [[Production Plan]]
- [[Cutting Job]]
