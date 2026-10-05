# NestJS discovery spike

Spike for [issue #38](https://github.com/Avi-E-Koenig/shearpath/issues/38): a small, throwaway proof that every technology the walking skeleton ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34)) relies on works together end to end. It is its own pnpm workspace, outside any build graph. Each ticket adds a slice, and records a **keep** or **change** verdict for each item it covers.

## Summary

Every item from #38, the one command that runs it, and the verdict. All of them together: `pnpm check`. Every command except `item:structure` and `item:monorepo` first starts PostgreSQL 18 and nginx in Docker and rebuilds the test database. The detail and the surprises are under [Verdicts](#verdicts), per ticket.

| #38 item | Command | Verdict |
|---|---|---|
| NestJS structure: thin modules over framework-free packages, `@nestjs/*` banned in `packages/` | `pnpm item:structure` | **keep**, with NestJS pinned at 12 (ESM only) and packages limited to erasable syntax (D1, D14) |
| Contracts: zod → nestjs-zod → OpenAPI → typed client, problem details, `Idempotency-Key` | `pnpm item:contracts` | **keep**; OpenAPI names come from DTO class names; event payloads need their own schemas (D8, D14) |
| Data access: postgres.js, zod-parsed rows, `SERIALIZABLE` with retry, `SET LOCAL` workspace, `shearpath_app` | `pnpm item:data-access` | **keep**, with one RLS helper function (D3) and a decision on the reservation backstop (D4) |
| Idempotency: key, request hash, stored response | `pnpm item:idempotency` | **change**: the interceptor can't store; the unit of work does (D9), refusals included (D10) |
| Live updates: outbox → `events` → emitter → room, WebSocket only, nginx, replay, duplicates dropped | `pnpm item:live-updates` | **change**: the current emitter and adapter don't interoperate; the skeleton sends the adapter's message with its own `pg_notify` (D12) |
| Standalone worker: shares config, logging and database; refuses to start without its migrations | `pnpm item:worker` | **keep**, with a fourth database role for the publisher (D11) |
| Migrations: dbmate with reverses, round trip, `schema.sql` check, `deploy:check`, the manual flow | `pnpm item:migrations` | **change**: roles to a per-cluster bootstrap, snapshot by `pg_dump` with grants, who creates schemas (D5, D6, D7, D13) |
| Tests: Vitest against PostgreSQL 18, the race for the last sheet | `pnpm item:tests` | **keep** Vitest; `unplugin-swc` turned out unnecessary (D2) |
| Monorepo: pnpm workspaces and Turborepo with capped concurrency | `pnpm item:monorepo` | **keep** |

### Decisions for #53

Each **change** verdict was decided by the user on 5 October 2026, **every one as recommended**, and carried into the ADRs listed and `docs/architecture.md` (amended ADRs are marked in [the ADR index](../../docs/adr/README.md)). The skeleton (#34) builds on the decided form, not the spike's code where they differ: for example D4's stored reserved total, D5's migrator-only migrations, D10's stored refusals and D12's own sender. Where a per-ticket row below still says "for the user to decide" or "open", or describes the emitter as the sender, this table supersedes it. The "two PostgreSQL drivers" verdict follows from D12 and is recorded in ADR 0018.

| | Decision | Recommendation (decided) | ADRs |
|---|---|---|---|
| D1 | Pin NestJS 12, which is ESM only | Yes | 0017 |
| D2 | Drop `unplugin-swc` from Vitest; keep swc only to run the apps | Yes | 0017 |
| D3 | Every policy and column default uses one SQL function, `platform.current_workspace_id()`, with the `nullif` fix | Yes | 0015, 0020 |
| D4 | A backstop for reservations as claims: a stored reserved total with `CHECK (reserved <= on_hand)`, or `SERIALIZABLE` alone | The stored total, as ADR 0011's "second line" and architecture.md already expect | 0011 |
| D5 | Who creates schemas: the superuser inside migrations, or `shearpath_migrator` after the bootstrap grants it `CREATE` on the database | The bootstrap grant, so migrations run wholly as the migrator | 0019, 0020 |
| D6 | Roles live in a per-cluster bootstrap (the spike's `db/roles.sql`, `db/bootstrap/` in the skeleton), not a migration | Yes | 0019, 0020 |
| D7 | The schema snapshot is a normalized `pg_dump` with owners and grants; dbmate's dump is off | Yes | 0019 |
| D8 | Events get their own versioned payload schemas in `contracts`, separate from REST shapes | Yes | 0012, architecture |
| D9 | Idempotency: the interceptor reads the key and target; storage happens inside the command's unit of work, hashing the parsed command | Yes | 0012, architecture |
| D10 | Store domain refusals (for example `409`) under the key, so a retry gets the original answer | Yes, as ADR 0012's "returns the original result" | 0012 |
| D11 | A fourth role, `shearpath_events`, with a cross-workspace policy on the outbox only | Yes | 0020 |
| D12 | Live delivery: pin adapter 0.3.1 with emitter 0.1.1, or keep the current adapter and send its message with our own `pg_notify` | Our own sender: awaitable, current adapter, can share the checkpoint's transaction | 0013 |
| D13 | Forced RLS applies to workspace data; transport and consumer tables are exempt | Yes | 0020 |
| D14 | Rules for the skeleton: packages use erasable syntax only; OpenAPI names come from DTO class names; every `docker compose run` passes `--no-deps`; services take the workspace from the session, not the handshake | Yes | 0015, 0017, 0019, architecture |

## Run it

Needs Node 24, Corepack (for the pinned pnpm) and Docker.

```shell
cd spikes/nest-discovery
pnpm check    # install, start PostgreSQL 18, recreate and migrate the test database, then typecheck, lint and test
pnpm generate # regenerate the OpenAPI document from the controllers, then the typed client from it
pnpm db:round-trip          # apply, reverse, compare and reapply every migration on a scratch database
pnpm db:schema-check <env>  # compare shearpath_<env> with db/schema.sql, owners and grants included
pnpm db:snapshot            # rewrite db/schema.sql and db/required-migrations.txt from a database migrated from empty
pnpm deploy:check <env>     # the deploy gate: every required migration applied, schema exact
```

The manual migration flow is in [RUNBOOK.md](RUNBOOK.md).

`pnpm check` is `pnpm install`, then `pnpm db:test` (which also starts nginx on `localhost:8418`) ([scripts/db-test.sh](scripts/db-test.sh)), then `turbo run typecheck lint test --concurrency=2`. PostgreSQL listens on `localhost:5418` and keeps its data in tmpfs. `docker compose down` stops it.

## Layout

```text
apps/api/             NestJS 12 on Express; one thin module per package. Two commands:
                      `pnpm --filter @spike/api start` (HTTP) and `... events` (the worker)
packages/api-client/  the OpenAPI document and the typed client generated from it
packages/contracts/   REST schemas in zod, including problem details (no NestJS)
packages/platform/    connection and workspace-scoped transactions (no NestJS)
packages/inventory/   the sheet slice: SQL and zod row schemas (no NestJS)
packages/live-client/ the Socket.IO client: join, buffer, replay to the boundary, drop duplicates
packages/migrations/  round trip, schema check, required set and deploy:check (no NestJS)
checks/               lint-boundary and Turborepo checks
db/migrations/        dbmate migrations, each with a reverse
db/roles.sql          the roles, created once per cluster
docker/nginx/         the proxy in front of api, WebSocket upgrades on /socket.io/
db/schema.sql         the schema snapshot, with owners and grants
db/required-migrations.txt  every migration the build requires, recorded with the snapshot
```

## Verdicts

### Tracer bullet ([#46](https://github.com/Avi-E-Koenig/shearpath/issues/46))

`GET /api/v1/inventory/sheets` returns the current workspace's sheets, read as `shearpath_app` through row-level security, and [apps/api/test/sheets.test.ts](apps/api/test/sheets.test.ts) proves it against PostgreSQL 18.

| Item | Verdict | What surprised us |
|---|---|---|
| pnpm workspaces, Node 24, `packageManager` pin (ADR 0016) | **keep** | pnpm 12 blocks dependency build scripts until allowed (`allowBuilds` in `pnpm-workspace.yaml`, here for `@swc/core`), and it holds back very recently published packages unless excluded; it wrote those exclusions into `pnpm-workspace.yaml` by itself. Both are supply-chain defaults worth keeping. |
| Turborepo with capped concurrency (ADR 0016) | **keep** | Turborepo 2.11 writes an `AGENTS.md` into the repo whenever it detects an AI agent running it; `"agentGuidance": false` in `turbo.json` turns that off. `--concurrency=2` on the CLI; [checks/boundaries.test.ts](checks/boundaries.test.ts) fails if a root script runs `turbo run` without it. |
| Framework-free packages, one thin NestJS module each (ADR 0017) | **keep** | Nothing. The packages export TypeScript source, so no build step sits between them and the app. |
| Lint rule blocking `@nestjs/*` in `packages/` (ADR 0017) | **keep** | ESLint's built-in `no-restricted-imports`, scoped to every TypeScript and JavaScript file under `packages/`, is enough; no plugin needed. The check lints a snippet as if it lived in a package. |
| NestJS version | **change** (pin 12) | NestJS 12 (current, released August 2026) ships as ESM only. Relative imports need explicit `.ts` extensions (`allowImportingTsExtensions`). It worked here unchanged, but nestjs-zod 5.5 declares peers only up to NestJS 11; #48 tests whether it works anyway. ADR 0017 names no version, so it should say 12 and ESM. |
| PostgreSQL 18, and dbmate, in Docker Compose (ADRs 0008, 0019) | **keep** | Nothing. dbmate's official image (2.36.0) ships `pg_dump` 18.6, which `dbmate dump` needs to match the server, so nothing needs installing on the host but Docker. |
| dbmate migration creating the three roles and the table with forced RLS (ADRs 0019, 0020) | **keep**, with open questions | Roles are cluster-wide, not per database, so the migration creates them only when missing, yet its reverse drops them unconditionally; #49's round trip tests what that does. Creating roles needs a superuser, so this migration runs as `postgres` and switches to `shearpath_migrator` (`SET LOCAL ROLE`) to own what it creates; `shearpath_migrator` is `NOLOGIN` here. Passwords are per environment, so they stay out of migrations: the test setup sets them. |
| Committed `schema.sql` (ADRs 0019, 0020) | **change** | dbmate dumps with `--no-owner --no-privileges`, so [db/schema.sql](db/schema.sql) shows tables and policies but no grants and no owners. ADR 0020 counts on the snapshot diff to make "a missing grant or policy visible in review"; for grants it doesn't. #49 decides how the schema check covers them. PostgreSQL 18's `pg_dump` also adds `\restrict` lines, which dbmate pins to a fixed key so the file stays stable. |
| `SET LOCAL` workspace for row-level security (ADRs 0015, 0020) | **change** (the policy form) | `SET LOCAL` takes no bind parameter, so the code uses `set_config('app.workspace_id', $1, true)`, which has the same transaction-local effect. Once a pooled connection has used it, `current_setting('app.workspace_id', true)` returns `''` instead of NULL, and a plain `::uuid` cast in the policy throws on the next query without a workspace. Every policy needs `nullif(current_setting(...), '')::uuid`; the test forces both cases on one connection. By #47 that expression repeats in every policy and column default, so the skeleton should wrap it in one SQL function, such as `platform.current_workspace_id()`. The read helper also runs `READ ONLY`, and queries take a `WorkspaceTx` that only the helper creates, so no query runs unscoped. |
| postgres.js tagged templates, rows parsed with zod (ADR 0018) | **keep** | Nothing. |
| Connected as `shearpath_app` (ADR 0020) | **keep** | The test asserts `current_user`, `rolbypassrls` and `rolsuper`, and that the app sees no rows with no workspace set. The app role gets only `SELECT` until a ticket writes. |
| Workspace resolved once per request (ADR 0015) | **keep**, as a guard later | A param decorator reading an `x-workspace-id` header was enough here. The architecture's guard and cookie come with the skeleton. |
| Vitest with `unplugin-swc` (ADR 0017) | **change** (drop the plugin, probably) | Vitest 5 runs on Vite 8, whose Oxc transform emits decorator metadata itself: [apps/api/test/decorator-metadata.test.ts](apps/api/test/decorator-metadata.test.ts), which injects by constructor type alone, passes with and without the plugin (`pnpm --filter @spike/api test:no-swc`). Jest was not needed. The plugin stays in for now; the skeleton can drop it once the remaining tickets pass without it. |

### Reserve with `SERIALIZABLE` retry ([#47](https://github.com/Avi-E-Koenig/shearpath/issues/47))

`POST /api/v1/inventory/reservations` reserves quantity from a sheet. Reservations are claims ([ADR 0004](../../docs/adr/0004-reservations-are-claims.md)): free stock is the sheet's quantity minus its reservations, and the command writes a `ReservationMade` outbox row in the same transaction. [apps/api/test/reserve.test.ts](apps/api/test/reserve.test.ts) covers the race, the retries, the outbox and isolation.

| Item | Verdict | What surprised us |
|---|---|---|
| `SERIALIZABLE` unit of work with retry on `40001` (ADR 0011) | **keep** | Five concurrent requests for the last sheet: one `201`, four `409`, and nothing over-reserved. With the isolation switched to `READ COMMITTED`, the same test gets five `201`s, so it really does catch write skew. `inUnitOfWork` in `platform` owns the transaction, the workspace setting and the retry; `reserve` in `inventory` never sees a retry. A forced failure (`raise ... using errcode = 'serialization_failure'`) gives a real `40001` from the server, so the retry tests need no mocks. |
| Retry limit and its error (ADR 0011) | **keep** | Past the limit, `SerializationRetriesExhausted` says how many attempts it made and keeps the last `40001` as its `cause`; the API maps it to `503`. The jitter is "full jitter": before retry *n*, a random wait up to `baseDelayMs × 2ⁿ` (10 ms, 20 ms, 40 ms … by default). |
| Outbox row in the same transaction (ADR 0006) | **keep** | `workspace_id` defaults from the transaction's workspace setting, so writers can't put an event in the wrong workspace. An identity column needed no sequence grant for `shearpath_app`. A refused reservation, or a failure after the event was written, leaves no row. |
| Row-level security on every table, `shearpath_app` without bypass (ADRs 0015, 0020) | **keep** | Another workspace's sheet answers `404`, not `403`: under RLS it simply isn't there. `set row_security = off` as `shearpath_app` fails rather than silently filtering, and `alter table ... no force row level security` fails because the app doesn't own the table. |
| Free stock computed from claims, with no constraint backstop (ADRs 0004, 0011) | **change**, for the user to decide | ADR 0011 keeps check constraints as "a second line" that works "because stock commands update the balance in their own transaction". With claims, free stock is `quantity - sum(reservations)`, which no check constraint can see, so here `SERIALIZABLE` is the only guard. Options: keep a `reserved` balance column with `check (reserved <= quantity)` updated by each reservation, or record that claims rely on `SERIALIZABLE` alone. |
| Command idempotency (ADRs 0006, 0011) | done in #50 | Before #50, a resent POST reserved twice. Events carry no schema version yet either; that waits for the skeleton. |
| Domain errors stay plain classes (ADR 0017) | **keep** | One NestJS exception filter in `api` maps them to HTTP statuses, so `inventory` imports nothing from NestJS. #48 turns the bodies into problem details. |
| Migrations as `shearpath_migrator` (ADR 0020) | **change** (who creates schemas) | `shearpath_migrator` has no `CREATE` on the database, so `CREATE SCHEMA` under `SET ROLE` fails; the superuser has to create each schema `AUTHORIZATION shearpath_migrator`. dbmate also printed `Applied:` for the failing migration before reporting the error and rolling it back. Read the exit code, not the log. |

### Contracts from zod to OpenAPI to a typed client ([#48](https://github.com/Avi-E-Koenig/shearpath/issues/48))

Request and response schemas live once in `packages/contracts`. `api` turns them into nestjs-zod DTOs, which validate requests and serialize responses. The same DTOs produce [the OpenAPI document](packages/api-client/openapi.json), and openapi-typescript and openapi-fetch turn that into the client. [apps/api/test/contract.test.ts](apps/api/test/contract.test.ts) covers validation, problem details, drift and the client against a running app. [packages/api-client/test/breaking-change.test.ts](packages/api-client/test/breaking-change.test.ts) renames a response field and checks that the consumer code stops type-checking.

| Item | Verdict | What surprised us |
|---|---|---|
| nestjs-zod validation and serialization (ADRs 0012, 0017) | **keep**, watch the peer range | nestjs-zod 5.5 declares peers only up to NestJS 11 and `@nestjs/swagger` 11, but it works unchanged on 12 (pnpm warns). `@ZodResponse` sets the status, the serializer and the OpenAPI response in one decorator; without an explicit `status` it documents the response as `default`, and openapi-fetch then types `data` as `never`. A `@Body()` DTO needs `design:paramtypes`, which also works without swc. |
| zod schemas named once (ADR 0012) | **change** (where names come from) | A root `.meta({ id })` makes zod emit the root as a `$ref` into `$defs`, and nestjs-zod 5.5's `cleanupOpenApiDoc` then rejects it ("multiple schemas with name `Sheet_Output`"). OpenAPI component names come from the DTO class names instead, so the classes drop the `Dto` suffix. Response components get an `_Output` suffix. |
| OpenAPI generated, one command (ADR 0012) | **keep** | `pnpm generate` boots the Nest app without listening (postgres.js connects lazily, so no database is needed), writes the document, then regenerates the client types. The script runs through `@swc-node/register`, because Node's own type stripping can't run decorators. Two tests fail on drift: the committed document against the code, and the committed client types against the document. The generator and the drift test share one function, because the CLI's output differs from the programmatic API's. pnpm also flagged `@scarf/scarf`, download telemetry pulled in by `swagger-ui-dist`; its install script is denied in `pnpm-workspace.yaml`. |
| Typed client: openapi-typescript and openapi-fetch (ADR 0012) | **keep** | Both are small and explicit: one generated types file and a thin wrapper around `fetch`. Problem bodies come back typed in `error`. openapi-typescript 7 declares a peer of TypeScript 5 but runs fine on 6. |
| Problem details for every error (ADR 0012) | **keep** | One catch-all filter in `api` turns validation errors, domain errors, a missing workspace and unknown routes into `application/problem+json` with a stable `code` from a zod enum in `contracts`. So clients branch on `code`, never on message text. The first version turned every framework error except 404 into a `500`, including Express's `400` for malformed JSON; framework errors now keep their status (`bad-request`). Adding a domain error still means editing three places: the `ProblemCode` enum, the filter's table and the controller's `@ApiProblems`. The skeleton should derive the last two from one table. |
| Where the schemas live (ADRs 0016, 0017) | **change**, for the user to decide | Moving the schemas to `contracts` makes `inventory` depend on the REST shapes, and the `ReservationMade` event's payload is now the REST `Reservation`. Renaming a REST field would silently change stored events, which the architecture says carry a schema version and must keep loading. Options: separate, versioned event schemas in `contracts`, or let the context own its schemas and have `contracts` re-export them. |

### Migration operations ([#49](https://github.com/Avi-E-Koenig/shearpath/issues/49))

[packages/migrations](packages/migrations/src) runs the safeguards from ADR 0019 against the spike's migrations, and [its tests](packages/migrations/test/operations.test.ts) cover each failure the ticket names. The draft runbook is [RUNBOOK.md](RUNBOOK.md); [its one end-to-end run](db/rehearsals/2026-10-05-dev.md) on a `dev` database included a restore rehearsal.

| Item | Verdict | What surprised us |
|---|---|---|
| Round trip in CI (ADR 0019) | **keep** | dbmate can't stop at a version (`up` applies everything), so each step runs on a copy of the folder holding the migrations up to that one. dbmate creates `schema_migrations` on its first run, and it refuses to run on an empty folder, so the round trip creates that table itself before comparing. A reverse that leaves an index behind fails with the diff. |
| Roles in a migration (ADRs 0019, 0020) | **change** | The round trip proved it: the reverse of the first migration can't drop a role while another database in the cluster uses it. Roles are cluster-wide, so they moved to [db/roles.sql](db/roles.sql), run once per cluster before any migration. This supersedes #46's "keep, with open questions". |
| Committed `schema.sql` (ADRs 0019, 0020) | **change** (who writes it) | dbmate's dump leaves out owners and grants, and the dbmate container wrote it as `root`. `pnpm db:snapshot` now writes the snapshot with `pg_dump --schema-only`, owners and grants included. Comments, session settings and pg_dump's per-run `\restrict` keys are dropped, so two dumps from different pg_dump builds compare equal. dbmate's own dump is switched off. A revoked grant now fails the check, which closes #46's gap. |
| `deploy:check` against the full required set (ADR 0019) | **keep** | `pnpm db:snapshot` records the build's required set in [db/required-migrations.txt](db/required-migrations.txt) next to the schema snapshot, and a test keeps it equal to the migrations folder. A late-merged migration with an older timestamp than ones already applied is refused, and so is any schema difference. Newer migrations pass the required-set test, but a newer one that changes the schema fails the exact match; only a data-only one gets through. Passwords come from `READONLY_DB_PASSWORD` and `APP_DB_PASSWORD`. It runs as `shearpath_readonly`, which needed `SELECT` on dbmate's `schema_migrations`, granted by the first migration. `dbmate up --strict` would refuse out-of-order migrations outright; the runbook doesn't use it, because ADR 0019 allows them. |
| Reversing a failed batch (ADR 0019) | **keep**, with a caveat | `dbmate rollback` reverses the **highest applied version**, not the most recently applied. If a batch adds a migration older than one already there, `rollback` would undo the wrong one. The runbook says to reverse such a migration by hand. The partial-batch CI test from ADR 0019 isn't in this spike. |
| The manual flow and a restore rehearsal (ADR 0019) | **keep** | Every step ran clean on the first try; step 4, the reverse, wasn't needed. dbmate prints `Applied:` or `Rolled back:` before it reports a failed transaction, so the runbook says to trust the exit code. `verify dev` runs the full API suite, which writes test rows into dev; staging's verify will need its own, cleaner scenario. |

### Idempotent reserve ([#50](https://github.com/Avi-E-Koenig/shearpath/issues/50))

The reserve command requires an `Idempotency-Key` header, which is declared in the contract and appears in the generated client. [apps/api/test/idempotency.test.ts](apps/api/test/idempotency.test.ts) covers repeats, reuse with a different request, a race on one key, and workspace scope.

| Item | Verdict | What surprised us |
|---|---|---|
| An interceptor storing (workspace, key, request hash, response) (ADRs 0006, 0012) | **change** (the split) | An interceptor runs outside the command's transaction, so if it stored and replayed responses itself, two racing requests with one key could both reserve. The interceptor now only requires the header and records the method, the route *template* and its params. The handler passes that, with the **parsed** command, to `idempotent()` in `platform`, which hashes them and reads and writes `platform.idempotency_key` inside the same `SERIALIZABLE` unit of work as the command. The first version hashed the raw body in the interceptor, which runs before validation, so a field the schema drops or a trailing slash gave a different hash for the same command. `@IdempotentCommand()` bundles the interceptor, the OpenAPI header and the `422` problem. |
| Same key, same request: one effect, same response | **keep** | Five concurrent requests with one key all get `201` with the same reservation id, and one row is written. The duplicates conflict on the key's row; `SERIALIZABLE` reports that as `40001`, the unit of work retries, and the retry finds the stored response. No unique-violation handling was needed. |
| Same key, different request | **keep** | `422 idempotency-key-reused`, as problem details. |
| Keys scoped to the workspace (ADR 0015) | **keep** | The key's primary key leads with `workspace_id`, which defaults from the transaction's workspace setting, and RLS hides other workspaces' keys. So the same key in two workspaces is two commands. |
| Header in the generated client (ADR 0012) | **keep** | `Idempotency-Key` is a required header in the generated types, so a consumer that forgets it fails type checking. |
| What a refusal leaves behind | **open**, for the user to decide | A refusal such as `409 insufficient-free-stock` rolls back the whole transaction, key row included. A retry with the same key after stock arrives would then succeed. ADR 0012's "returns the original result" could mean either. Storing refusals would need errors that platform can serialize. Keys also never expire yet. |

### The events worker numbers the outbox ([#51](https://github.com/Avi-E-Koenig/shearpath/issues/51))

`events` is a second command in `apps/api` ([src/events/main.ts](apps/api/src/events/main.ts)). It's a NestJS standalone application context with no HTTP, and it shares the config, the logger and `DatabaseModule` with `api`. Its outbox publisher (`numberOutbox` in `platform`) polls, takes `pg_try_advisory_xact_lock`, and numbers committed, unnumbered rows. [apps/api/test/events.test.ts](apps/api/test/events.test.ts) covers numbering, the lock, two workers, a late commit and the startup check.

| Item | Verdict | What surprised us |
|---|---|---|
| `events` as a NestJS standalone application sharing config, logging and the database provider (ADR 0017) | **keep** | `DatabaseModule.forRoot(config => url)` lets each command pick its role from one shared config. In tests, Nest 12's `TestingModule` is itself the application context, so `init()` runs the lifecycle hooks; there is no `createNestApplicationContext`. The poll loop stops in `beforeApplicationShutdown`, so it finishes its tick before the database module closes the pool. Both commands log JSON lines through Nest's `ConsoleLogger({ json: true })`. Config is still read with `loadConfig()` rather than injected; the skeleton should provide it once. |
| One publisher at a time, by advisory lock (ADR 0006) | **keep** | `pg_try_advisory_xact_lock` per batch: a second worker skips instead of waiting, and the lock ends with the transaction, so a crashed worker can't hold it. Two workers running together gave 40 events 40 distinct numbers. Numbering from `max(publication_seq)` inside the lock leaves no gaps, which the ADR allowed for but didn't require. |
| No id watermark; a late commit is numbered later (ADR 0006) | **keep** | Proven directly: a transaction takes an outbox id, stays open while a later id commits and is numbered, then commits; its row gets the next number, higher than the later id's. |
| Startup check with the required set from `deploy:check` (ADR 0019) | **keep** | `assertMigrated` and `recordedRequiredMigrations` in `@spike/migrations` serve both, and one `StartupCheckModule` serves both commands, `api` and `events`. The worker refuses to start with a late-merged migration missing, and starts against a database with newer migrations than it requires. |
| The publisher's database role (ADR 0020) | **change**, for the user to decide | The publisher reads every workspace's outbox, which `shearpath_app` can't do under forced RLS, by design. It connects as a fourth role, `shearpath_events`, with an explicit cross-workspace policy on `platform.outbox_event` only and `UPDATE` on `publication_seq` only. It can't read any other table. ADR 0020 names three roles. |
| Packages run by Node directly | **change** (a rule) | The `db:snapshot` CLI runs under Node's own type stripping, which rejects TypeScript parameter properties (`constructor(readonly x)`). The packages now extend a shared `tsconfig.packages.json` that sets `erasableSyntaxOnly`, so `tsc` catches that; the apps keep decorators and need swc. Also, `shearpath_app` can insert outbox rows but not read back even their ids (`RETURNING` needs `SELECT`). |

### Live updates reach a client through nginx ([#52](https://github.com/Avi-E-Koenig/shearpath/issues/52))

`events` now also runs the live-delivery consumer. It reads numbered events after its own checkpoint, emits each to its workspace-and-topic room through `@socket.io/postgres-emitter`, and checkpoints only after the emits went out. `api` runs a Socket.IO gateway on the postgres adapter. On subscribe it joins the room, fixes the boundary and replays from the client's cursor. nginx (Docker) proxies `/socket.io/` with WebSocket upgrades to `api`, which in the tests runs inside Vitest on the host. [packages/live-client](packages/live-client/src/index.ts) is the Node client, WebSocket only. [apps/api/test/live.test.ts](apps/api/test/live.test.ts) covers delivery through nginx, replay after a reconnect, a re-emit after a crash, isolation, and a connection without a workspace.

| Item | Verdict | What surprised us |
|---|---|---|
| `@socket.io/postgres-emitter` with `@socket.io/postgres-adapter` (ADR 0013) | **change**, for the user to decide | **The current releases don't work together.** Adapter 0.4.0 and 0.5.0 route each notification by a top-level `nsp` that emitter 0.1.1, the latest, never sends, so every emit is silently dropped. A direct probe confirmed it: 0 deliveries with adapter 0.5.0 or 0.4.0, and 1 once `nsp` is added by hand or with adapter 0.3.1. The spike pins adapter **0.3.1** (February 2023). Options: keep that pair pinned, or drop the emitter and `pg_notify` the adapter's current message format ourselves, which is awaitable and could even ride in the checkpoint's transaction. |
| Checkpoint only after the emit succeeded (ADR 0013) | **keep**, with a shim | The emitter's `emit()` returns nothing and swallows publish errors, so nothing could be awaited. `ConfirmedEmitterPool` in `platform` hands the emitter a pool backed by one reserved postgres.js connection. Emits leave in order, and `flush()` throws if any `NOTIFY` failed, before the checkpoint commits. The emitter's attachment path for payloads over 8 kB sends its `NOTIFY` only after an insert, outside what `flush()` can wait for, so it is switched off: an oversized event fails the flush loudly and stays undelivered until fixed. A crash injected between emit and checkpoint makes the consumer emit again, and the client drops the duplicate. The "crash" is an error thrown inside the checkpoint transaction, not a killed process. |
| Join, buffer, boundary, replay; drop duplicates (ADR 0013) | **keep** | The gateway joins before reading the boundary, so an event numbered in between is replayed or buffered, never lost. Replay is proven end to end by holding the reconnect until two events had been emitted to nobody: the client got them through replay (`replayed: 2`), in order, with no gap. The buffer is proven in [the client's unit tests](packages/live-client/test/subscription.test.ts), where live events arrive mid-replay, out of order, and partly duplicated. The review found three client bugs: buffering started a tick late; a resume that failed mid-replay blocked all later ones; and after a server-side disconnect the client reconnected without resuming, so it was back but out of its room. It now resumes on every `connect` after the first, one resume at a time. |
| WebSocket transport only, through nginx (ADR 0013) | **keep** | `transports: ['websocket']` on both sides; a long-polling handshake through nginx gets `400 Transport unknown`, so the server side is proven, not just the client's setting. nginx needs the `Upgrade` and `Connection` headers and a long `proxy_read_timeout` on `/socket.io/`; Docker reaches the host's `api` through `host-gateway`. Nest's `@nestjs/platform-socket.io` pins `socket.io` exactly (4.8.3), so a direct dependency on 4.8.4 made two copies with clashing types until a pnpm override. |
| Rooms by workspace and topic (ADRs 0013, 0015) | **keep** | The workspace is fixed once per connection by Socket.IO middleware, so a socket can only join its own workspace's rooms; a client in another workspace received nothing. A connection without a valid workspace gets a `connect_error`, which the client doesn't retry; a server-side disconnect there would have looped. The spike takes the workspace from the handshake **unauthenticated**, so any client could name any workspace; the skeleton must take it from the session. Room checks against the demo role (ADR 0007) are not in the spike. |
| Two PostgreSQL drivers | **change** (accept it) | The adapter and emitter need `pg` (node-postgres) for `LISTEN`; everything else uses postgres.js. The emitter shim avoids `pg` in `events`, but `api` keeps a small `pg` pool for the adapter. The adapter also deletes from its attachments table every 30 s, so that table and its grants exist even though payloads stay under 8 kB. `deploy:check` caught a missing `shearpath_readonly` grant on it: `pg_dump` locks every table it dumps. |
| RLS on non-workspace tables (ADR 0020) | **change**, for the user to decide | ADR 0020 says every new table forces row-level security. `platform.consumer_checkpoint` (one row per consumer) and `platform.socket_io_attachments` (transport scratch space) hold no workspace data, so they have none. The ADR should scope the rule to workspace data, or these need a policy anyway. |
| Docker Compose in the test loop | **change** (a rule) | `docker compose run dbmate`, through `depends_on`, **recreated the postgres container** on every run with Compose 5.5.1, even with an unchanged config hash. Its data is on tmpfs, so tests failed at random, including a gap that looked like a replay bug. Every `run` now passes `--no-deps`. Separately, the test helper `until()` used to return silently on timeout, which let an early version of the replay test pass on replay alone; it now fails. A busy run also showed a real `40001` on top of the two forced ones in the retry test, which now asserts at least the forced count. |
| Not covered | open | Adapter loss with browser sockets connected (ADR 0013 says to disconnect them at once), a gap too old to replay, and checking a room against the demo role. Polling loops also had to drain while batches came back full, or a backlog of test events delayed delivery by seconds. |
