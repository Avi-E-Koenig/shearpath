---
type: decision
subsystem: [planning, production, events]
status: accepted
aliases: [Plan Revision Floor Notification]
release: B
sources: ["[[Persona Interview]]"]
updated: 2026-12-03
---
# Revision Floor Notification

- **Decision:** Releasing a work order revision immediately notifies everyone whose work it changes:
  - Each **station** holding affected WIP or queued work gets an acknowledgment task and a banner on its screen. Further reports on affected groups stay blocked until acknowledged ([[Work Order Revision]]).
  - The **warehouse** is notified when an open or in-progress issue request is changed or withdrawn.
  - The **planner and supervisor** see pending acknowledgments with waiting time; an acknowledgment left open past a threshold escalates to monitor operations.

  Implemented as seeded [[Routing Rule]]s on a `work_order.revision_released` event. Planned for release B with the [[Mid-Production Change Story]].
- **As built (release B):** the acknowledgment names a station only when the parts lie at that station's input; otherwise it goes to every operator.
- **Date:** 2026-09-29
- **Rationale:** Acknowledgment alone didn't guarantee the station learned about the change in time; today changes travel by people walking over, often too late.
- **Affects:** [[Work Order Revision]], [[Routing Rule]], [[Two-Sided Transfer]]
- **Revisit when:** timing thresholds are tuned with observers.
