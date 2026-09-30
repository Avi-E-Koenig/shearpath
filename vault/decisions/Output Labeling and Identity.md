---
type: decision
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Output Labeling and Identity

- **Decision:** After processing, the operator chooses per produced group whether its parts become **tracked parts** (each with its own identity, quantity 1) or one **part group** (N parts of the same order item, state and run under one identity). An identity advances through the route rather than being replaced at each operation; only genuine transformation or assembly creates child identities. Small parts are tracked as part groups, with no identity for an individual part. Scannable labels for these identities come in a later release ([[External Label]]).
- **Original decisions:** 1, 4, 77
- **Date:** 2026-09-29
- **Rationale:** Tracking must match what was physically identified; replaces the earlier new-SKU-per-stage model.
- **Affects:** [[Part Group]], [[Traceability Granularity]]
- **Revisit when:** assembly or rework enters scope.
