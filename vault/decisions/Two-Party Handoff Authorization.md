---
type: decision
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Two-Party Handoff Authorization

- **Decision:** Each transfer confirmation is authorized by its own functional role (dispatch/pickup, receipt/placement) and records its actor. No universal different-person rule; separation policy and user-role assignment come later. Requesting a move is distinct from executing and confirming it.
- **Original decisions:** 12, 30
- **Date:** 2026-09-29
- **Rationale:** Separate confirmations make station availability trustworthy.
- **Affects:** [[Two-Sided Transfer]], [[Functional Role]]
- **Revisit when:** assigning real users to roles.
