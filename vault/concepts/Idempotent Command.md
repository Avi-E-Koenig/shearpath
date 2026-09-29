---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Idempotent Command

Every state-changing request carries a client idempotency key. Repeating a command with the same key returns the committed result and has no further effect: no double dispatch, double consumption, double production or duplicate event.

## Rules
- Database uniqueness constraints back the key (for example one confirmation per transfer and side).
- Concurrent requests use conditional status/version updates so at most one effect commits.
- A transaction is accepted once or not at all; its ledger lines, lineage, order progress and projections agree.
- Unknown or invalid state blocks an unsafe action and explains why; an unknown state never implies success.
- Imports are idempotent across transports: the same source key and revision via file or API yields one change ([[Order Import]]).

## Related
- [[Two-Sided Transfer]]
- [[Domain Event]]
- [[Verification Gates]]
