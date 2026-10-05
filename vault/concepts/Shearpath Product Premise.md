---
type: concept
status: accepted
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]", "[[Discovery and Decisions]]", "[[Intake Document Set]]", "[[Persona Interview]]", "[[Brief Voice Interview]]"]
updated: 2026-10-05
---
# Shearpath Product Premise

When something in the flow needs someone to step in, Shearpath tells the right person as soon as it happens, so the problem can't wait behind more urgent work ([[Brief Voice Interview]]). Notifications lead; one record of the work makes them trustworthy. That record follows one chain from imported order to cutting job, physical stock movement, actual production and a manager's trace.

In a plant of any size (the owner saw it in a 50-person factory) the planner, warehouse lead, supervisor and station operator each see only their own corner and sync by walking up to each other, often too late ([[Personas]]). The classic failure is a customer changing an order mid-production ([[Mid-Production Change Story]]).

The product brief pitches it to customers; the README addresses hiring managers ([[Demo Audience]]). It is built on a fictional sheet-metal workshop, is not a production MES and must not claim production readiness.

## Rules
- All data is fictional and visibly labeled as demo data. No real employer names, schemas, customers or records.
- Role switching in the demo is a presentation device, not security. See [[Role]].
- Market demand, buyer budget and fit are unvalidated. Treat commercial value as a hypothesis. See [[Product Market Validation]].

## Hypotheses to test with the demo
| Observation | Hypothesis | What to learn |
|---|---|---|
| Cutting layouts and reports are hard to connect to inventory | A shared order, material and run trace gives a useful operational picture | Can an unfamiliar viewer explain where an item came from and where it is? |
| Jobs draw from flexible or pinned stock | A reservation gate plus exact source recording prevents stock conflicts | Do planner and warehouse see the same free versus claimed quantity? |
| Small pieces move as groups; large ones carry labels | Tracking granularity must match what was physically identified | Does the UI avoid promising history for an unlabeled loose piece? |
| Handoffs involve leaving, transit and arrival | Separate confirmations make station availability trustworthy | Does a viewer understand why dispatched material isn't processable yet? |
| Exceptions need accountable people | Durable events and a claimable inbox make ownership visible | Can the viewer see who must act and what resolves the task? |

## Success criteria
A first release opens without credentials, is understood in under a minute, can be operated in about three minutes, and can be explained from stored event and movement history. See [[Demo Experience]].

## Out of scope for the first release
ERP sync, real label providers, machine telemetry, purchasing, costing, scheduling, multi-site, assembly, irregular nesting, advanced rework, automatic correction of dependent downstream work, and production-grade identity management.

## Related
- [[Two-Order Guillotine Scenario]]
- [[Release Slices]]
- [[Alternatives Landscape]]
- [[Risks and Assumptions]]
