---
type: concept
status: accepted
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]", "[[Discovery and Decisions]]", "[[Intake Document Set]]", "[[Persona Interview]]"]
updated: 2026-09-29
---
# Shearpath Product Premise

Small and mid-sized manufacturers record production and stock movements in separate places, so nobody can say where material is or whether an order is on track. Shearpath follows one chain from imported order to cutting plan, physical stock movement, actual production and a manager's trace, all in one record.

At a large, busy plant the planner, warehouse lead, supervisor and station operator each see only their own corner and sync by walking up to each other, often too late ([[Personas]]). The classic failure is a customer changing an order mid-production ([[Mid-Production Change Story]]).

It is a **portfolio demo** for hiring managers and prospective customers, built on a fictional sheet-metal workshop. It is not a production MES and must not claim production readiness.

## Rules
- All data is fictional and visibly labeled as demo data. No real employer names, schemas, customers or records.
- Role switching in the demo is a presentation device, not security. See [[Functional Role]].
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
