---
type: concept
subsystem: [planning, production]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Plan Revision With WIP

When a plan is revised while WIP exists, the planner decides per identified group and quantity whether it continues on the old route or moves to the new one, with source state, destination revision, reason and effective time.

## Rules
- A counted group may be **split by integer quantity**: one handling unit keeps the old route, a newly labeled one takes the new route. Quantities total the original and both keep lineage. An individually labeled unit can't be split.
- Completed operations and past reports keep their revision; nothing is replayed.
- Reassignment validates that the WIP is a valid input to the new remaining route; incompatible material needs a rework or disposition plan.
- A route change moves no stock; a changed station destination needs a transfer.
- **Acknowledgment:** for WIP already at a station, the report-processing role must acknowledge the changed instructions before recording more work. The acknowledgment records actor and time, emits an event, and goes stale if instructions change again. Unacknowledged groups are shown as awaiting acknowledgment.
- Releasing the revision notifies affected stations and the warehouse immediately ([[Plan Revision Floor Notification]]).

## Related
- [[Production Plan]]
- [[Handling Unit]]
