---
status: accepted
---
# Stock is an append-only ledger with rebuildable balances

Physical stock is recorded as signed ledger lines grouped by business transaction, and every balance is a projection that can be rebuilt by replaying them. Nothing posted is ever edited: a mistake is fixed by a correction, a new linked record stating old and new values. We chose this over a table of current quantities because Shearpath's promise is that every number can be explained, and a mutable balance can only say what the stock is, not how it got there.

## Considered options

- **Mutable balance table** (update the quantity in place, keep an optional audit log). Simpler to query, but the log and the balance can drift, and "why is it 8?" has no guaranteed answer.
- **Full event sourcing** for every entity. More than the demo needs; only stock movements require replay.

## Consequences

- Balance tables may exist for fast reads, but they must always reconcile with the ledger, and a rebuild check is part of the test suite. A balance that commands check stock against is written in the same transaction as its ledger lines, never later by an event consumer ([ADR 0011](0011-serializable-stock-commands.md)).
- Deleting or editing a posted line is never an option, even to fix a demo mistake.
- **One exception, for whole fictional workspaces.** Posted ledger history cannot be edited or selectively deleted. Staging maintenance may purge an entire retired fictional workspace after its sessions are invalidated and background work is completed, cancelled, or fenced. This operation is unavailable in prod. The purge requires all three: the staging environment, a workspace marked `fictional`, and `retired_at` set ([ADR 0015](0015-workspace-scoped-data.md)). `SEED_ALLOWED` alone does not authorize it.
