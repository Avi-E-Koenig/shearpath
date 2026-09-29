---
type: decision
subsystem: [events, production]
status: accepted
release: B
sources: ["[[Persona Interview]]"]
updated: 2026-09-29
---
# Operator Help Requests

- **Decision:** Station operators can raise a general help request (instructions, material, machine, quality, other) that routes immediately to the role able to answer, with station context attached, and escalates if work is stopped and nobody claims it. Modeled as a [[Help Request]] on the existing task and notification layer. Planned for release B, alongside the task inbox. Category-to-role routing and the escalation threshold are seeded defaults, open to tuning.
- **Date:** 2026-09-29
- **Rationale:** The persona interview found operators have no quick way to ask for instructions or help, so their work is disrupted more than it should be. The model had only specific requests (replacement, resume, remnant pickup).
- **Affects:** [[Task]], [[Notification Rule]], [[Demo Experience]], [[Release Slices]]
- **Revisit when:** observers try the demo; tune categories and routing.
