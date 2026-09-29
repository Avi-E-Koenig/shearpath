---
type: decision
subsystem: [inventory,planning]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Remnant Handling

- **Decision:** The operator's report makes a sufficiently specified remnant eligible immediately at its reported location; irregular pieces need geometry review (provisional: measured rectangles only, exact 2D outlines later). Remnants may stay at station output or move to storage via a recorded transfer. Planners can reserve a remnant only after confirmed arrival at defined remnant storage, confirmed by a storage-receiver role. Return starts with an operator pickup request routed to the dispatch/pickup role scoped to the station; pickup and storage receipt are separate confirmations.
- **Original decisions:** 23, 24, 25, 26, 27, 28, 29
- **Date:** 2026-09-29
- **Rationale:** Avoid promising layout feasibility from an area or bounding box.
- **Affects:** [[Remnant]]
- **Revisit when:** after the basic inventory flow is demoable, revisit exact 2D nesting.
