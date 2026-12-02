---
type: concept
status: draft
sources: ["[[Persona Interview]]", "[[Original Draft PRD]]", "[[Brief Voice Interview]]"]
updated: 2026-10-05
---
# Personas

Four people at a fictional fabrication plant of any size: even a 50-person team loses sync ([[Brief Voice Interview]]). None of them lacks skill; they lack a **shared, current picture**. Each sees only their own corner, and they sync by walking up to each other when they notice a problem, which is often too late.

| Persona | Their day | What hurts | What they need from Shearpath |
|---|---|---|---|
| **Planner** | Heads-down planning cutting jobs and material; constantly pulled into reacting to faults and changes | Learns about problems late and second-hand; can't see what's already cut, moving or waiting | Live state of every order and its material; changes that reach the floor immediately |
| **Warehouse lead** | Receiving, storing and issuing stock to stations | Struggles to supply stock on time and to track what's where, quickly | Clear issue requests; accurate stock by location, including what's reserved and in transit |
| **Supervisor** | Responsible for the whole floor | Often blind to what's happening across the floor | One view of progress, queues, blockages and who owns each exception |
| **Station operator** | Runs a machine against a queue of work | No quick way to ask for instructions or help; waits, or walks away from the machine | A fast channel to raise a problem and get an answer without leaving the station |

These map onto [[Role]]s: Planner; Dispatcher, Receiver and Intake clerk (warehouse lead); Supervisor; Operator.

## Rules
- In the demo, each role is acted by one fixed fictional person, who is recorded as a task's claimant: planner **Dana**, warehouse **Eli**, operator **Sam**, supervisor **Rina** (decided 2026-11-30 for [[Task Claims and Handoff]]; no accounts, see [[Role]]).
- Personas are composites of general operational experience. No real company, person or record.
- The primary story for the demo is the [[Mid-Production Change Story]].

## Gaps this exposed in the model (addressed)
- **Operator help requests:** operators had no general way to ask for instructions or help. Addressed by [[Help Request]] ([[Operator Help Requests]]).
- **Pushing changes to the floor:** work order revisions required acknowledgment, but nothing notified the station when a revision was released. Addressed by [[Revision Floor Notification]].

## Related
- [[Shearpath Product Premise]]
