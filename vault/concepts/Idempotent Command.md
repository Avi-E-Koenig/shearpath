---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]", "[[NestJS Discovery Spike]]"]
updated: 2026-10-06
---
# Idempotent Command

Every state-changing request carries a client idempotency key. Repeating a command with the same key returns the committed result and has no further effect: no double dispatch, double consumption, double production or duplicate event.

## Rules
- Database uniqueness constraints back the key (for example one confirmation per transfer and side).
- Concurrent requests use conditional status/version updates so at most one effect commits.
- A transaction is accepted once or not at all; its ledger lines, lineage, order progress and projections agree.
- Unknown or invalid state blocks an unsafe action and explains why; an unknown state never implies success.
- Imports are idempotent across transports: the same source key and revision via file or API yields one change ([[Order Import]]).
- The key's record is written **inside the command's own transaction**, so racing duplicates run once. The request hash covers the method, the route template with its target IDs, and the *parsed* command, so key order or an ignored field doesn't make it a different request. The same key with a different request is refused ([ADR 0012](../../docs/adr/0012-rest-json-api-with-openapi.md)).
- A refusal is a result too: the command's writes roll back to a savepoint and the key keeps the refusal, so a retry gets the original answer rather than a second attempt. A new intent needs a new key.
- Over REST (#97): a command without an `Idempotency-Key` header is refused with 400. The same key with a different request gets 422 `idempotency-key-reused`. A repeat gets the stored response or the stored refusal, with the original status.

## Related
- [[Two-Sided Transfer]]
- [[Event]]
- [[Verification Gates]]
