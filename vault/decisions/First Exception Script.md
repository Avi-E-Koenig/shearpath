---
type: decision
subsystem: [planning, production, events]
status: accepted
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]", "[[Persona Interview]]"]
updated: 2026-09-29
---
# First Exception Script

- **Decision:** Release B's exception is the [[Mid-Production Change Story]]. After the shared cut, the customer reduces O-101 from 8 panels to 6. The planner sees O-101's live state, releases a plan revision, and the folding station is notified and acknowledges it ([[Plan Revision Floor Notification]]). The extra panels are held as surplus for a planner decision ([[Output Variance]]), and the order timeline shows who did what.
- **Replaces:** the earlier candidate, a simulated external label failure on the B group with an incident task for the resolve-labeling-incidents role. [[Label Outage Handling]] stays in the model for a later release.
- **Date:** 2026-09-29
- **Rationale:** Every persona recognizes a customer change mid-production ([[Persona Interview]]), and it exercises the core model: live state, plan revision, acknowledgment, surplus and honest history. A label-service outage is a technical failure that mainly interests engineers.
- **Affects:** [[Release Slices]], [[Demo Experience]], [[Two-Order Guillotine Scenario]]
- **Revisit when:** building release B. Still open: how the change enters the demo, as a revised import ([[Order Import]]) or a planner action.
