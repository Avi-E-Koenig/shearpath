---
type: decision
subsystem: [events]
status: accepted
aliases: [Event and Notification Layer]
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Coordination Layer

- **Decision:** The maintain-event-policies role configures event definitions, routing, timing, channels and escalation; core facts stay immutable. The first demo implements the durable event, rule and notification-intent layer plus a queryable task and timeline surface, with a lightweight role-scoped in-app inbox. Delivery adapters are chosen later.
- **Original decisions:** 17, 82, 83
- **Date:** 2026-09-29
- **Rationale:** Makes ownership of exceptions visible without committing to a delivery channel.
- **Affects:** [[Event]], [[Routing Rule]], [[Task]]
- **Revisit when:** integrating a real notification channel.
