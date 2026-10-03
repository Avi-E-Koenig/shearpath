---
type: decision
subsystem: [production,planning]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Output Variance Handling

- **Decision:** Surplus is recorded as a variance and held for planner decision, never silently credited. Any shortfall immediately creates an event and planner task. The operator chooses to continue (bounded by the plan and reservation) or pause. Pause keeps the reservation; the planner may keep, reduce, release or reallocate it. Resuming needs planner approval; with a plan change, the revision is released first and the resume request decided against it.
- **Original decisions:** 36, 37, 38, 39, 40, 41
- **Date:** 2026-09-29
- **Rationale:** The planner learns about variance as soon as it happens; no silent allocation.
- **Affects:** [[Output Variance]], [[Work Order Pause and Resume]]
- **Revisit when:** evaluating combined revise-and-resume UI actions.
