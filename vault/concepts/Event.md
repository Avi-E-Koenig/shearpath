---
type: concept
subsystem: [events]
status: accepted
aliases: [Domain Event]
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]", "[[NestJS Discovery Spike]]"]
updated: 2026-10-06
---
# Event

A durable, versioned business fact produced by an accepted transaction. Separate from the [[Stock Ledger]] and from notification delivery.

**Envelope:** event ID, type, schema version, aggregate ID and version, actor, occurred and recorded time, correlation ID, typed entity references, plus quantity and unit where relevant and previous and new state.

| Family | Examples |
|---|---|
| Planning | Work order released or revised; reservation created, cancelled or reallocated; shortage found |
| Inventory | Intake recorded; stock issued or returned; hold placed or cleared; adjustment; label failed or recovered |
| Transfer | Pickup requested; left; partially arrived; arrived; discrepancy opened or resolved |
| Production | Run started or completed; output reported; surplus or shortfall; pause and resume |
| Damage | Reported; assessed; replacement requested through arrival; case resolved |

## Rules
- Written to a durable **outbox in the same commit** as the business change; retries never create a second event.
- Published after commit, at least once, to idempotent consumers.
- Live delivery to browsers is one more consumer: emits are retried until its checkpoint commits, and clients drop duplicates by publication number. A browser that missed something recovers by replay, not by trusting the live stream ([ADR 0013](../../docs/adr/0013-websocket-live-updates.md)). The sender confirms each emit before the checkpoint moves, which the off-the-shelf Socket.IO emitter couldn't do.
- Each event type has its **own versioned payload schema**, separate from the API's request and response shapes, so changing an endpoint never silently changes a stored event.
- Corrections produce new events; history is never rewritten. Old event versions stay readable through upcasters ([[Contract Evolution]]).
- Consumers ignore unknown optional fields and don't assume a closed list of event types.
- Core event meaning can't be redefined or suppressed by configuration.
- Dashboards are projections rebuilt from events, not independent truth.

## Related
- [[Routing Rule]]
- [[Task]]
