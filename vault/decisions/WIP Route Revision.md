---
type: decision
subsystem: [planning,production]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# WIP Route Revision

- **Decision:** On work order revision, the planner chooses per identified WIP group whether it keeps the old route or moves to the new one, validating compatibility and keeping the original historical revision. Groups may be split by integer quantity across old and new routes. The operator must acknowledge new instructions before further work; each later revision needs a new acknowledgment.
- **Original decisions:** 42, 43, 44
- **Date:** 2026-09-29
- **Rationale:** A revision never silently changes past or in-flight instructions.
- **Affects:** [[Work Order Revision]]
- **Revisit when:** rework routes are designed.
