---
status: accepted
---
# Events are written in the same transaction and processed after commit

Every state-changing action writes its ledger lines and an event describing them in one database transaction (a transactional outbox). A separate event processor reads committed events and creates tasks and alerts, and may retry freely because it deduplicates. We chose this over publishing to a message broker during the request because a fact must never be recorded without its event, or announced without being recorded, and the demo shouldn't need a broker to guarantee that.

## Considered options

- **Publish to a message broker during the request.** Standard at scale, but the commit and the publish can't be atomic, so one can happen without the other.
- **Create tasks inside the same transaction.** Atomic, but couples every business action to Coordination's rules and makes a routing failure roll back a physical fact.

## Consequences

- Tasks and alerts appear a moment after the action, not within it.
- A failure in routing or delivery never undoes a recorded fact; it stays retryable.
- Commands carry idempotency keys, so a retried action returns the original result instead of recording a second fact.
