---
type: decision
subsystem: [labeling]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Label Outage Policy

- **Decision:** For raw stock, a functional role may authorize one documented unlabelled movement of a specific lot with an alternate internal identifier; approval never covers future moves. For station output, the operator decides per movement to hold or proceed with a reliable temporary identifier. A failure immediately routes one task to the resolve-labeling-incidents role; whether and when the planner is alerted is maintainer configuration.
- **Original decisions:** 75, 76, 79, 80, 81
- **Date:** 2026-09-29
- **Rationale:** Label failures must not erase stock facts or halt the floor silently.
- **Affects:** [[Label Outage Handling]]
- **Revisit when:** escalation timing and planner visibility are defined.
