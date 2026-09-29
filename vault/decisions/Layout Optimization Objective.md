---
type: decision
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Layout Optimization Objective

- **Decision:** Fulfilling selected demand is a hard requirement; then minimize raw material used, then non-reusable scrap. Reusable remnants are tracked separately. The planner chooses solver input: a pinned lot or remnant, an allowed subset, or all eligible stock, and these constraints hold through release. The planner classifies each candidate leftover as remnant or scrap; solver suggestions are advisory, with no fixed threshold.
- **Original decisions:** 55, 56, 57
- **Date:** 2026-09-29
- **Rationale:** Material cost dominates; leftover value is a human judgment.
- **Affects:** [[Layout Candidate]], [[Remnant]]
- **Revisit when:** scheduling or cost weighting enters scope.
