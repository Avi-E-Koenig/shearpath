---
type: decision
subsystem: [labeling,events]
status: draft
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]", "[[Persona Interview]]"]
updated: 2026-09-29
---
# First Exception Script

- **Decision:** Open; current candidate: one simulated external label failure on the B group, creating one incident task for the resolve-labeling-incidents role, shown claimed and resolved after a successful retry, then B moves. Uses a fictional adapter.
- **Alternative candidate (from the [[Persona Interview]]):** a customer changes or cancels an order mid-production ([[Mid-Production Change Story]]). It is the failure every persona recognizes, and it exercises plan revision, operator acknowledgment and surplus handling rather than an external-service outage.
- **Date:** 2026-09-29
- **Rationale:** Demonstrates durable events, task ownership and failure isolation in one short story.
- **Affects:** [[Label Outage Handling]], [[Task]], [[Release Slices]]
- **Revisit when:** planning release B.
