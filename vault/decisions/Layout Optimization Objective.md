---
type: decision
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Layout Optimization Objective

- **Decision:** Fulfilling selected demand is a hard requirement; then minimize raw material used, then non-reusable scrap. Reusable remnants are tracked separately. The planner chooses solver input: a pinned lot or remnant, an allowed subset, or all eligible stock, and these constraints hold through release. The planner classifies each candidate leftover as remnant or scrap; solver suggestions are advisory, with no fixed threshold.
- **How the solver implements it** ([[Solver Packaging Spike]]): PackingSolver's `variable-sized-bin-packing` objective, with each sheet's cost set to its area, minimizes raw material when sheet sizes differ. Measure material as sheet **area**, not sheet count: a solution with more but smaller sheets can use less material.
- **Original decisions:** 55, 56, 57
- **Date:** 2026-09-29
- **Rationale:** Material cost dominates; leftover value is a human judgment.
- **Affects:** [[Layout Candidate]], [[Remnant]]
- **Revisit when:** scheduling or cost weighting enters scope.
