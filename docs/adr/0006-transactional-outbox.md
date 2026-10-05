---
status: accepted
---
# Events are written in the same transaction and processed after commit

Every state-changing action writes its ledger lines and an event describing them in one database transaction (a transactional outbox). A separate event processor reads committed events and creates tasks and alerts, and may retry freely because it deduplicates. We chose this over publishing to a message broker during the request because a fact must never be recorded without its event, or announced without being recorded, and the demo shouldn't need a broker to guarantee that.

## Publication order

The order in which transactions take ids is not the order in which they commit. A reader that advances past the highest id it has seen will permanently miss a lower id that commits later. So delivery doesn't follow the outbox id:

- **One outbox publisher** runs at a time, held by a PostgreSQL advisory lock. In one transaction, it takes committed outbox rows that have no `publication_seq` yet and numbers them. It keeps no id watermark. A late commit is numbered later instead of skipped, and a restarted publisher picks up whatever is still unnumbered.
- **Consumers** (projections, tasks, the WebSocket gateway) read in `publication_seq` order. A consumer that writes to the database commits its `publication_seq` checkpoint in the same transaction as those writes.
- **The outbox id** stays the event's identity, which consumers use to deduplicate.
- This guarantees a publication order that cannot skip a late-committing event: no event becomes visible behind a cursor that has already passed it. It is not the transactions' commit order, and the numbers may have harmless gaps where a publisher transaction rolled back. No consumer may assume more.

## Considered options

- **Advance a cursor over the outbox id, or filter by the oldest running transaction.** Simpler, but transaction ids and outbox ids are assigned in different orders, so both can still skip an event that commits late.
- **Publish to a message broker during the request.** Standard at scale, but the commit and the publish can't be atomic, so one can happen without the other.
- **Create tasks inside the same transaction.** Atomic, but couples every business action to Coordination's rules and makes a routing failure roll back a physical fact.

## Consequences

- Tasks and alerts appear a moment after the action, not within it.
- A failure in routing or delivery never undoes a recorded fact; it stays retryable.
- Commands carry idempotency keys, so a retried action returns the original result instead of recording a second fact.
