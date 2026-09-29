---
type: concept
subsystem: [inventory, planning]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Remnant

A reusable leftover with its own identity, grade, thickness, measured dimensions (or shape), mass with its source where relevant, location, quality status, and links to its source lot, layout and run. It is a distinct item, not "part of a sheet" in the original lot.

## Rules
- **The operator's report is authoritative** for dimensions, spec and reusable status; no inventory-controller acceptance is needed.
- A measured rectangular remnant can be offered for compatible rectangular layouts. An irregular one is labeled, located and traced but held as "geometry review required".
- It starts at the producing station's output and may stay there or move to remnant storage via a recorded transfer. Reporting it doesn't move it.
- **Planning gate:** a planner can reserve or select it for another order only after a storage receiver confirms arrival and exact placement. At station output or in transit it is visible but not allocatable.
- Return flow: the operator emits a pickup request → a collection task for the dispatch/pickup role scoped to the station → pickup confirms "left" → storage receipt confirms slot. No stock moves at request time.
- Partial processing of a remnant creates a new remnant identity with updated geometry and lineage.
- Remnants never consolidate with full sheets; identical remnants may group only on a full spec match.
- Whether a leftover is expected remnant or scrap is the planner's call when reviewing a candidate layout ([[Layout Candidate]]).

## Related
- [[Leftover Disposition]]
- [[Remnant Handling]]
