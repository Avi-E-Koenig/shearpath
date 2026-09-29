---
type: concept
subsystem: [production, planning]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Batch Pause and Resume

## Rules
- Pausing records a reason, notifies the planner, and blocks new processing reports for the batch.
- Pause does **not** release the reservation. The planner may keep, reduce, release or reallocate unused quantity, recording impact and reason. Issued stock at a station still needs a physical return before it's free elsewhere.
- To resume, the operator requests planner approval. The planner approves or denies against the current plan, reservations and usable station input.
- If the plan must change, the planner releases the new revision first, then decides the resume request against it.
- Approval references the plan revision and batch state; if either changes before restart, a fresh request is needed.
- The operator explicitly restarts; approval alone records no processing.
- Pause, request, decision and reservation changes all emit events.

## Related
- [[Output Variance]]
- [[Production Plan]]
