---
type: concept
subsystem: [events]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Task Handoff

How a claimed [[Task]] changes hands.

## Rules
- **Release:** the claimant may return an unfinished task to its role queue, with a reason. Prior history is kept.
- **Requested takeover:** the claimant may ask a named eligible person to review and take over. The request appears in that person's inbox but transfers nothing by itself.
- The claimant stays responsible and able to act until the recipient **accepts**; acceptance is an atomic ownership change that removes the claimant's action rights.
- The recipient may decline; the claimant may withdraw the request or release the task. Completion closes any pending request.
- The recipient must hold the role and business authorization; nomination bypasses nothing.
- Every transition is visible to all as activity; only the recipient gets an actionable entry.
- **Stale claims:** no automatic expiry, forced release or escalation in the current phase.

## Related
- [[Task Claims and Handoff]]
