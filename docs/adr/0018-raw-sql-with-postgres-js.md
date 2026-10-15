---
status: accepted
---
# Data access is raw SQL through node-postgres, with zod-checked rows

Repositories write plain SQL with the node-postgres (`pg`) driver, and every query parses its rows with a zod schema. There is no ORM or query builder. We chose this because the design leans on PostgreSQL features that ORMs hide or fight: `SERIALIZABLE` transactions with retry ([ADR 0011](0011-serializable-stock-commands.md)), row-level security set per transaction ([ADR 0015](0015-workspace-scoped-data.md)), `SKIP LOCKED` queue claims ([ADR 0010](0010-solver-workers-with-postgres-queue.md)), one schema per context, and append-only grants on the ledger ([ADR 0002](0002-append-only-stock-ledger.md)). Raw SQL keeps every one of them visible and reviewable.

*Amended 2026-10-15 ([#90](https://github.com/Avi-E-Koenig/shearpath/issues/90)): the driver changed from postgres.js to node-postgres.* postgres.js 3.4.9, its latest release, mishandles a connection that drops inside `sql.begin()`. Its callback keeps running, and the statements it sends next can autocommit on a reconnected session, so half of a command commits ([porsager/postgres#1248](https://github.com/porsager/postgres/issues/1248)). It also crashes the process with an uncaught `TypeError` and can leave the pool stuck. No fix had been released. We reproduced the crash and the stuck pool. Against the same scenarios, node-postgres 8.23 rejected every later statement and the `COMMIT`, committed nothing, raised no uncaught exception, and its pool recovered. The change came before the ledger existed, while only `platform` and the migration tooling used the driver.

## Rules

- **Parameterized by construction.** Queries are written with `platform`'s `sql` tagged template, which turns every interpolated value into a bound parameter (`$1`, `$2`, ...). Building SQL from strings is not allowed, and neither is hand-numbering placeholders.
- **Rows are parsed, not cast.** A query's zod schema fails the integration tests as soon as the SQL and its type disagree.
- **Every repository query has an integration test** against real PostgreSQL. There are no mocked SQL layers.
- **Transactions come from `platform`.** Repositories receive the unit of work's transaction. They never open their own, and never touch a `pg` client directly.
- **A transaction is closed once it ends.** After a commit, a rollback or a lost connection, its statements throw. A handler branch that outlives its transaction can't write into the connection's next transaction. A connection that broke is discarded, not returned to the pool.
- **Every pool and checked-out client has an `error` listener** (in `platform`). node-postgres emits `error` when an idle or checked-out connection dies, and an unhandled `error` event would crash the process.

## Considered options

- **postgres.js.** The original choice: tagged templates built in, and fast. Replaced for the connection-loss bugs above (#90). Worth another look if a release fixes #1248.
- **Kysely** (typed query builder). Close to SQL with explicit transactions, but it adds a layer between the reader and the SQL.
- **Drizzle.** Schema in TypeScript with generated migrations. Grants, schemas per context and RLS still end up as hand-written SQL.
- **Prisma.** Weak control over isolation levels and per-transaction settings.
- **Generated types (pgTyped).** Needs a live database at build time and more tooling. zod parsing gives the same safety through tests.
- **A separate query service in another language** (suggested 2026-10-15). It would move the same connection-loss problem onto a network hop between Node and the service. It would also split the unit of work, whose transaction, savepoints and SERIALIZABLE retry live in-process, and add a second language and deploy unit.

## Consequences

- SQL correctness rests on the integration tests, so they run locally and in CI with the same command.
- Schema changes are plain SQL migrations ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)).
- One driver throughout. The Socket.IO postgres adapter ([ADR 0013](0013-websocket-live-updates.md)) also runs on node-postgres, so the second driver the 2026-10-05 amendment allowed for `LISTEN` is now the only one.
- The file keeps its original name, so links to it still work.
