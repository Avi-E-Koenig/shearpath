---
type: decision
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Raw Stock Intake

- **Decision:** Raw lots are created inside the app, posting opening receipt movements; orders still arrive through import. The receive-inventory role creates a lot and confirms its warehouse location as one receipt transaction.
- **Original decisions:** 72, 73
- **Date:** 2026-09-29
- **Rationale:** Stock intake and planning are separate functions.
- **Affects:** [[Material Lot]]
- **Revisit when:** purchasing or supplier integration is considered.
