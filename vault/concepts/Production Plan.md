---
type: concept
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Production Plan

Answers **what, how, where and from what** before work starts: finished item and quantity, operation route, station capability, material spec, layout revision and expected yield, expected scrap and remnants, default labeling method, and [[Lot Selection Policy]].

Status: draft → released → completed / cancelled, with a revision number.

## Rules
- Only a released revision can execute, and only once its [[Reservation]] gate is met.
- Planned quantities are expectations, never inventory movements. Actuals come from reports.
- Any change after release creates a new revision with a reason. Existing transactions keep pointing at the revision they used.
- The first operation appears in the warehouse issue queue; later operations receive identified WIP from the prior step.
- In-flight WIP on a revised plan: see [[Plan Revision With WIP]].

## Related
- [[Production Batch]]
- [[Cutting Job]]
