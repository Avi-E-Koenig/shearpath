---
status: accepted
---
# Commands that change stock run at SERIALIZABLE isolation, with automatic retry

Every command that changes stock (ledger entries, reservations, transfers, production reports, corrections) runs in a PostgreSQL `SERIALIZABLE` transaction. A serialization failure (SQLSTATE `40001`) is retried automatically a few times, with jitter. Reads and queries stay at `READ COMMITTED`. We chose this over `READ COMMITTED` with explicit row locks because there, correctness depends on every command locking exactly the right rows, and one missed lock is a silent race: two planners reserving the last two sheets could both succeed. With `SERIALIZABLE`, the database detects such conflicts, and at demo volume the retries are cheap.

## Rules

- **Command boundary.** The outermost command handler opens the transaction as a unit of work, retries on `40001`, and fails with a clear error after the retry limit. A command that calls another context's command, such as Inventory's issue against a reservation calling the Stock Ledger's dispatch, passes its unit of work along. The joined handler writes only its own context's tables and never retries on its own: a serialization failure aborts the whole transaction, so only the whole unit can be retried. Business code never sees a retry.
- **Authoritative reads.** Stock checks read balances and reservations written in the same kind of serializable transaction, never an asynchronous projection. Two commands that both read a projection and both append ledger lines give the database no conflict to detect.
- **Idempotency.** Commands are idempotent ([Idempotent Command](<../../vault/concepts/Idempotent Command.md>)), so a retried transaction or a resent request can't double-apply.
- **Constraints as a second line.** Check constraints (no negative on-hand or reserved quantity) and unique keys still apply. They work because stock commands update the balance in their own transaction. They catch bugs, not concurrency. Reservations are claims ([ADR 0004](0004-reservations-are-claims.md)), so Inventory also keeps a stored reserved total, which `reserve` and `cancel` update in their own transaction, under `CHECK (reserved <= on_hand)`. A free quantity computed only from the sum of claims has no constraint to catch an over-reservation, as the discovery spike showed. *Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`).*
- **Outbox.** Outbox rows are written in the same serializable transaction ([ADR 0006](0006-transactional-outbox.md)), so an event exists only if its change committed.
- **Solve-job claims** use `READ COMMITTED` with `SELECT … FOR UPDATE SKIP LOCKED` ([ADR 0010](0010-solver-workers-with-postgres-queue.md)). That is what SKIP LOCKED is designed for, and the queue isn't stock. Saving a solve's result touches no stock.
- **Short transactions.** No solver calls, HTTP calls or user waits inside a transaction.

## Considered options

- **`READ COMMITTED` with `SELECT … FOR UPDATE`.** Fast and familiar, but correctness depends on every command locking the right rows. Write skew is easy to miss.
- **`REPEATABLE READ` with constraints.** Stops some anomalies but not write skew, such as two reservations each seeing enough stock. It would still need explicit locks.

## Consequences

- Throughput under heavy contention drops as retries grow. Not a concern at demo or early commercial volume. If it becomes one, hot paths can move to explicit locking, measured first.
- Tests include concurrent commands, for example two reservations racing for the last sheet, and assert that exactly one wins.
