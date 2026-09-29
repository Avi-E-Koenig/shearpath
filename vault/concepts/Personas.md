---
type: concept
status: draft
sources: ["[[Persona Interview]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Personas

Four people at a large, busy fictional fabrication plant. None of them lacks skill; they lack a **shared, current picture**. Each sees only their own corner, and they sync by walking up to each other when they notice a problem, which is often too late.

| Persona | Their day | What hurts | What they need from Shearpath |
|---|---|---|---|
| **Planner** | Heads-down planning cutting jobs and material; constantly pulled into reacting to faults and changes | Learns about problems late and second-hand; can't see what's already cut, moving or waiting | Live state of every order and its material; changes that reach the floor immediately |
| **Warehouse lead** | Receiving, storing and issuing stock to stations | Struggles to supply stock on time and to track what's where, quickly | Clear issue requests; accurate stock by location, including what's reserved and in transit |
| **Supervisor** | Responsible for the whole floor | Often blind to what's happening across a large floor | One view of progress, queues, blockages and who owns each exception |
| **Station operator** | Runs a machine against a queue of work | No quick way to ask for instructions or help; waits, or walks away from the machine | A fast channel to raise a problem and get an answer without leaving the station |

These map onto [[Functional Role]]s: plan production; confirm dispatch and receipt (warehouse); monitor operations (supervisor); report processing (operator).

## Rules
- Personas are composites of general operational experience. No real company, person or record.
- The primary story for the demo is the [[Mid-Production Change Story]].

## Gaps this exposes in the model
- **Operator help requests:** the model has specific operator requests (replacement material, resume, remnant pickup) but no general "I need instructions or help" request routed to a role. Candidate for the [[Task]] model.
- **Pushing changes to the floor:** plan revisions require operator acknowledgment ([[Plan Revision With WIP]]), but nothing yet says the affected station is notified the moment a revision is released. Candidate [[Notification Rule]].

## Related
- [[Shearpath Product Premise]]
