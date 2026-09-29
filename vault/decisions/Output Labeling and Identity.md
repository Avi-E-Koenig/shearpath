---
type: decision
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Output Labeling and Identity

- **Decision:** After processing, the operator labels each produced group either individually (one label per unit, quantity 1) or as a group (one label for N units of the same item, state and source). One stable unit ID under the unique order item advances through route states; only genuine transformation or assembly creates child identities. Small unlabelable pieces are a stated group-tracking exception with no per-piece scan identity.
- **Original decisions:** 1, 4, 77
- **Date:** 2026-09-29
- **Rationale:** Tracking must match what was physically identified; replaces the earlier new-SKU-per-stage model.
- **Affects:** [[Handling Unit]], [[Traceability Granularity]]
- **Revisit when:** assembly or rework enters scope.
