---
type: decision
subsystem: [planning, production, events]
status: accepted
release: B
sources: ["[[Persona Interview]]"]
updated: 2026-09-29
---
# Plan Revision Floor Notification

- **Decision:** Releasing a plan revision immediately notifies everyone whose work it changes:
  - Each **station** holding affected WIP or queued work gets an acknowledgment task and a banner on its screen. Further reports on affected groups stay blocked until acknowledged ([[Plan Revision With WIP]]).
  - The **warehouse** is notified when an open or in-progress issue request is changed or withdrawn.
  - The **planner and supervisor** see pending acknowledgments with waiting time; an acknowledgment left open past a threshold escalates to monitor operations.

  Implemented as seeded [[Notification Rule]]s on a `plan.revision_released` event. Planned for release B with the [[Mid-Production Change Story]].
- **Date:** 2026-09-29
- **Rationale:** Acknowledgment alone didn't guarantee the station learned about the change in time; today changes travel by people walking over, often too late.
- **Affects:** [[Plan Revision With WIP]], [[Notification Rule]], [[Two-Sided Transfer]]
- **Revisit when:** timing thresholds are tuned with observers.
