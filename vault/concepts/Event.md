---
type: concept
subsystem: [events]
status: accepted
aliases: [Domain Event]
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Event

A durable, versioned business fact produced by an accepted transaction. Separate from the [[Stock Ledger]] and from notification delivery.

**Envelope:** event ID, type, schema version, aggregate ID and version, actor, occurred and recorded time, correlation ID, typed entity references, plus quantity and unit where relevant and previous and new state.

| Family | Examples |
|---|---|
| Planning | Work order released or revised; reservation created, released or reallocated; shortage found |
| Inventory | Stock received, issued or returned; hold placed or cleared; adjustment; label failed or recovered |
| Transfer | Pickup requested; left; partially arrived; arrived; discrepancy opened or resolved |
| Production | Run started or completed; output reported; surplus or shortfall; pause and resume |
| Damage | Reported; assessed; replacement requested through arrival; case resolved |

## Rules
- Written to a durable **outbox in the same commit** as the business change; retries never create a second event.
- Published after commit, at least once, to idempotent consumers.
- Corrections produce new events; history is never rewritten. Old event versions stay readable through upcasters ([[Contract Evolution]]).
- Consumers ignore unknown optional fields and don't assume a closed list of event types.
- Core event meaning can't be redefined or suppressed by configuration.
- Dashboards are projections rebuilt from events, not independent truth.

## Related
- [[Routing Rule]]
- [[Task]]
