---
status: accepted
---
# Data access is raw SQL through postgres.js, with zod-checked rows

Repositories write plain SQL with the postgres.js driver, and every query parses its rows with a zod schema. There is no ORM or query builder. We chose this because the design leans on PostgreSQL features that ORMs hide or fight: `SERIALIZABLE` transactions with retry ([ADR 0011](0011-serializable-stock-commands.md)), row-level security set per transaction ([ADR 0015](0015-workspace-scoped-data.md)), `SKIP LOCKED` queue claims ([ADR 0010](0010-solver-workers-with-postgres-queue.md)), one schema per context, and append-only grants on the ledger ([ADR 0002](0002-append-only-stock-ledger.md)). Raw SQL keeps every one of them visible and reviewable.

## Rules

- **Parameterized by construction.** postgres.js queries are tagged templates, so every interpolated value is a bound parameter. Building SQL from strings is not allowed.
- **Rows are parsed, not cast.** A query's zod schema fails the integration tests as soon as the SQL and its type disagree.
- **Every repository query has an integration test** against real PostgreSQL. There are no mocked SQL layers.
- **Transactions come from `platform`.** Repositories receive the unit of work's connection. They never open their own.

## Considered options

- **Kysely** (typed query builder). Close to SQL with explicit transactions, but it adds a layer between the reader and the SQL.
- **Drizzle.** Schema in TypeScript with generated migrations. Grants, schemas per context and RLS still end up as hand-written SQL.
- **Prisma.** Weak control over isolation levels and per-transaction settings.
- **node-postgres (`pg`).** The most common driver, but placeholders and parameter arrays are built by hand, which makes string concatenation an easy mistake.
- **Generated types (pgTyped).** Needs a live database at build time and more tooling. zod parsing gives the same safety through tests.

## Consequences

- SQL correctness rests on the integration tests, so they run locally and in CI with the same command.
- Schema changes are plain SQL migrations ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)).
- One exception: the Socket.IO postgres adapter needs a small node-postgres (`pg`) pool in `api` for `LISTEN` ([ADR 0013](0013-websocket-live-updates.md)). No repository uses it. *Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`).*
