# Shearpath — Architecture (release A)

How release A is built and run. [design.md](design.md) explains *what* the system models and why: contexts, the stock ledger, reservations, the solver adapter. This document explains *how*: processes, code layout, storage, APIs and the cross-cutting rules. Each decision links to its record in [docs/adr](adr/README.md). Tracked in [#33](https://github.com/Avi-E-Koenig/shearpath/issues/33).

## 1. Runtime and deployment

Everything runs in Docker under one Compose file, on any Docker host. The hosting choice is deferred ([ADR 0008](adr/0008-docker-everywhere-host-deferred.md)).

```mermaid
flowchart LR
  browser["Browser<br/>role views"] -- "HTTPS: /, /api, /socket.io" --> proxy["proxy<br/>(nginx)"]
  proxy --> web["web<br/>Next.js static export"]
  proxy -- "REST /api/v1" --> api["api<br/>commands, queries,<br/>Socket.IO gateway"]
  proxy -- "WebSocket /socket.io" --> api
  api <--> db[("postgres<br/>data, ledger, outbox,<br/>solve queue")]
  events["events<br/>outbox publisher,<br/>consumers, live sender"] <--> db
  worker["solver-worker ×N<br/>PackingSolver child processes"] <--> db
  db -. "LISTEN/NOTIFY" .-> worker
  events -. "pg_notify to the Socket.IO adapter" .-> api
  person(["person running dbmate"]) -. "manual migrations" .-> db
```

| Service | Image | Role | Scales |
|---|---|---|---|
| `proxy` | nginx | TLS and routing: `/` to `web`; `/api` and `/socket.io` to `api` (with WebSocket upgrade, no sticky sessions needed) | 1 |
| `web` | `apps/web-next` | Next.js + MUI static export, served by nginx, one route per view ([ADR 0023](adr/0023-nextjs-mui-static-frontend.md)) | 1 |
| `api` | `apps/api` | NestJS on Express: REST commands and queries ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)), plus the Socket.IO gateway, which accepts connections, joins rooms and replays missed events ([ADR 0013](adr/0013-websocket-live-updates.md)). Never runs the solver. | replicas, stateless |
| `events` | `apps/api`, separate command (NestJS standalone) | Outbox publisher and consumers: numbers committed events in publication order, updates screen projections, creates tasks and notifications, and, through a separate live-delivery consumer with its own checkpoint, emits each event to its Socket.IO room; it is the only sender of live updates ([ADR 0006](adr/0006-transactional-outbox.md), [ADR 0013](adr/0013-websocket-live-updates.md)) | 1, enforced by an advisory lock (one checkpoint per consumer) |
| `solver-worker` | `apps/solver-worker` | NestJS standalone. Claims solve jobs and runs each as a PackingSolver child process ([ADR 0010](adr/0010-solver-workers-with-postgres-queue.md)) | replicas; `SOLVER_CONCURRENCY` solves each |
| `postgres` | PostgreSQL 18 | All state: business data, ledger, outbox, solve queue, and the Socket.IO adapter's channel | 1 |

**Migrations are not a service.** A person applies them with dbmate, one environment at a time: dev, then staging, then prod, with a backup before and a testing phase after each ([ADR 0019](adr/0019-manual-reversible-migrations-with-dbmate.md), [runbook](runbooks/migrations.md)). `api`, `events` and `solver-worker` refuse to start if any migration in their required set is missing. Newer, compatible migrations are allowed. The database roles, and the migrator's right to create schemas, come from a bootstrap run once per cluster, not from a migration ([ADR 0020](adr/0020-database-roles-and-forced-rls.md)).

**Environments** ([ADR 0014](adr/0014-staging-and-prod-environments.md)). The same Compose file runs **staging** and **prod**, with different environment files:

| | Staging | Prod |
|---|---|---|
| Deploys | the `staging` branch | tagged releases from `main` |
| Data | the demo, seeded; reset replaces the workspace | real data, never seeded, reset or purged |
| Database and volumes | its own | its own |

**Configuration** comes only from environment variables and secrets: database URL, public URL, `DEMO_MODE`, `SEED_ALLOWED`, solver limits and `SOLVER_CONCURRENCY`. Data lives in named volumes. All logs go to stdout.

## 2. Code structure

One TypeScript monorepo, managed with pnpm workspaces and Turborepo ([ADR 0016](adr/0016-pnpm-turborepo-monorepo.md)), on Node 24. The apps run on NestJS; the packages don't depend on it ([ADR 0017](adr/0017-nestjs-backend-framework.md)).

```text
apps/
  api/              REST + Socket.IO gateway; also the `events` command
  solver-worker/    job claiming, child-process runner, limits, quiet-period stop
  web-next/         the web app: Next.js + MUI static export, one route per view (ADR 0023)
packages/
  contracts/        REST, event and WebSocket schemas (zod): source of OpenAPI and the typed client
  platform/         workspace scoping, transactions with retry, idempotency, outbox, logging
  stock-ledger/     shared kernel: locations, ledger lines, transfers, balances
  ordering/         import, validation, approval, order items and revisions
  planning/         work orders, routes, cutting profiles, cutting jobs, solve jobs, layouts
  inventory/        lots, receipt, reservations, issue, free quantity
  production/       runs, production reports, part groups, lineage, variance
  coordination/     tasks and notifications (minimal in release A; full in B)
  auth/             accounts, memberships, sessions, sign-in throttling and the bootstrap, through
                    the shearpath_auth role only (ADR 0022)
  solver-adapter/   instance building, certificate parsing, independent validation
db/
  bootstrap/        roles and grants, run once per cluster by a person (the spike's db/roles.sql)
  migrations/       dbmate migrations: plain SQL, each with a reverse
  schema.sql        committed schema snapshot with owners and grants, checked in CI and in every environment
  required-migrations.txt  every migration the build requires, written with the snapshot
  src/, test/       the migration safeguards (round trip, snapshot, schema check, deploy:check, reverse) and
                    the database test harness, which only a package's test/ folder may import (lint)
benchmarks/         public and real-case layout data (fixtures for solver-adapter)
spikes/             throwaway experiments, outside the build graph
```

**Inside a context package**, in three layers:
- `domain/`: pure types and rules, with no I/O. Unit-tested.
- `application/`: command and query handlers. They open a unit of work, or join the caller's, then call the domain, write their own context's rows (ledger lines, balances, outbox events), and return the result. Only the outermost unit of work commits and retries ([ADR 0011](adr/0011-serializable-stock-commands.md)).
- `infrastructure/`: SQL repositories: raw SQL through node-postgres with `platform`'s `sql` tagged template, each query's rows parsed with zod ([ADR 0018](adr/0018-raw-sql-with-postgres-js.md)).

**Dependency rules**, enforced by a lint rule:
- A context may depend on `platform`, `stock-ledger` and `contracts`, and on another context's **published API only**: its exported command and query functions and its event types, never its tables or internals. This is how [the context map](../GLOSSARY-MAP.md) relationships become code: for example, Planning calls Inventory's `reserve` command.
- `apps/*` assemble packages, each through one thin NestJS module per context. Packages never import apps, and never import `@nestjs/*`.
- Packages use erasable TypeScript syntax only (`erasableSyntaxOnly`), because command-line tools run them under Node's own type stripping. The apps use decorators and run through swc ([ADR 0017](adr/0017-nestjs-backend-framework.md)).
- `solver-adapter` knows nothing about the database. The worker and Planning both use it.

## 3. Persistence

One PostgreSQL database per environment, with one **schema per context**: `ordering`, `planning`, `inventory`, `production`, `ledger`, `coordination`, `platform` and `auth`. A context's tables are written only by that context's package.

**Every business table** carries `workspace_id`, which leads or is included in every key and index. PostgreSQL row-level security on `workspace_id`, forced on every workspace table, backs up the scoping in the data layer ([ADR 0015](adr/0015-workspace-scoped-data.md)). Every policy and `workspace_id` default reads the transaction's workspace through one function, `platform.current_workspace_id()`.

**Roles** ([ADR 0020](adr/0020-database-roles-and-forced-rls.md)): `shearpath_migrator` owns the schema and is used only by the person running migrations; `api` and the `events` consumers that write workspace data connect as `shearpath_app`, which can't update or delete ledger lines or bypass row-level security, and reads only its own workspace's outbox, for live replay; the `events` outbox publisher and live sender use `shearpath_events`, which reads every workspace's outbox, sets `publication_seq` and keeps its own checkpoints, and can touch no other business table; `solver-worker` uses `shearpath_solver`, which sees every workspace's solve queue and otherwise writes only a job's candidate and its event, in that job's workspace; `api` has a second pool as `shearpath_auth` for sign-in, sessions and accounts, which reads and writes the account, membership, session and attempt tables of every workspace and no business table, and inserts (never reads) outbox events for the administrators' changes, in the workspace its transaction is scoped to; `shearpath_readonly` serves checks and ad-hoc queries.

Release A tables (a sketch; the walking skeleton turns it into migrations):

| Schema | Tables | Notes |
|---|---|---|
| `platform` | `workspace`, `idempotency_key`, `outbox_event`, `consumer_checkpoint`, `socket_io_attachments` | `outbox_event.id` is the event's identity, used for deduplication. `outbox_event.publication_seq` is assigned by the outbox publisher after commit, and is the order for consumers and WebSocket resume (see Events in §6). `workspace` carries `fictional` and `retired_at` for demo replacement ([ADR 0015](adr/0015-workspace-scoped-data.md)). `consumer_checkpoint` and `socket_io_attachments` hold no workspace data, so they have no row-level security |
| `ledger` | `location`, `stock_txn`, `stock_line`, `transfer`, `balance` | `stock_line` is append-only (no UPDATE or DELETE grants). `balance` is updated in the same transaction as the `stock_line` rows that change it, so stock checks and the non-negative constraints read current numbers. It can still be rebuilt from `stock_line`. Every quantity carries its unit (sheets, pieces, scrap strips) ([ADR 0002](adr/0002-append-only-stock-ledger.md), [ADR 0003](adr/0003-two-sided-transfers.md)) |
| `inventory` | `lot`, `reservation` | free = usable − holds − active reservations ([ADR 0004](adr/0004-reservations-are-claims.md)). The reserved total is stored and updated by each reservation command, under `CHECK (reserved <= on_hand)` ([ADR 0011](adr/0011-serializable-stock-commands.md)). A reservation is active, issued or cancelled, and is issued whole or not at all |
| `ordering` | `import_batch`, `import_record`, `order`, `order_revision`, `order_item_revision`, `external_id_map` | revisions, never edits: a changed upstream order is an `order_revision` pending approval, its proposed items held with it, so nothing it proposes is plannable before it's accepted; upstream ids are kept only in the mapping table. `import_record` keeps every record's outcome, payload and field errors, rejected ones included, for audit and the import status lookup |
| `planning` | `cutting_profile_revision`, `work_order_revision`, `route_step`, `cutting_job`, `solve_job`, `layout_candidate` | `solve_job` is the solver queue (state, lease, attempts, settings, stop reason, solver commit, and the ending attempt's timings and peak memory). `layout_candidate.source` is `solver` or `precomputed` ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)). The release and the reservation that follows it are columns of `cutting_job` (released candidate, reservation, or Inventory's refusal while it awaits one) |
| `production` | `station`, `run`, `production_report`, `part_group`, `scrap`, `lineage_link`, `surplus_disposition` | a station has one input location, one output location and a non-empty set of operations (cut, fold); a location belongs to at most one station, and the database enforces that and the locations' types: the station's foreign keys include the type, so they rely on the Stock Ledger's `UNIQUE (workspace_id, id, type)` on `ledger.location`; a cut or fold run records its station and keeps both locations (runs from before stations have none, so the check on it isn't validated), a split has no station; input is consumed once per run; each order gets its own part group; scrap counts strips with each strip's size from the released layout, no weight ([Scrap Record Shape](<../vault/decisions/Scrap Record Shape.md>)); a fold turns a whole cut part group into a new, folded one linked to it, once, and only on a route that folds; release A takes only reports that match the plan. A work order revision that reduces the quantity splits the unfolded group where it lies (a `split` run, no report): one balanced `split` ledger transaction moves the pieces onto a continuing group and a `surplus` group, both linked to it; surplus and split groups aren't folded. The planner's decision on a surplus group is a `surplus_disposition` row (release B: keep as general stock), which takes it out of its order's demand without moving stock; it keeps its order item and lineage |
| `auth` | `account`, `membership`, `session`, `attempt` | the environment's accounts (username, display name, argon2id hash; no email), each account's roles per workspace, server-side sessions (only the token's hash; a workspace, or none while picking), and sign-in attempts for throttling, pruned after a day ([ADR 0022](adr/0022-self-hosted-accounts-and-sessions.md)). Reached only as `shearpath_auth`. `membership` and `session` force row-level security with one policy letting that role across workspaces; `account` and `attempt` hold no workspace |
| `coordination` | `notification`, `task` (release B) | alerts and tasks for a role, optionally at one station, written in the transaction of the command that raises them; a task is claimed before anyone acts, by the signed-in account (its id and display name) or in demo mode the role's fictional person (ADR 0007, ADR 0022), and any holder of its role resolves it (the claimant's account is a record, not a lock, #199), at most one unresolved per kind and subject. Kinds: the planner's order revision exception and surplus decision, and the operator's revision acknowledgment, which one action claims and resolves; folding a revised work order waits for it, wherever its parts lie. The acknowledgment names a station only when the parts lie at that station's input; anywhere else (a station output, a rack) it names none, so every operator sees it. The station field holds a station's id; acknowledgments from before that hold a location's id and aren't rewritten |

**Authoritative numbers stay inside the command.** `ledger.balance` and the reservation totals behind free quantity are written by the stock command itself, in its transaction, and every stock check reads them there. No command decides anything from an asynchronous projection.

**Projections** (read models for screens) are updated by the `events` consumers from the outbox, and may lag a moment behind. Because they can be rebuilt by replay, a projection bug is fixed by fixing the code and replaying.

## 4. API surface for the release A demo

The REST paths are versioned (`/api/v1/<context>/…`). Every command takes an `Idempotency-Key`, and errors are problem details with stable codes ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)). The calling role comes from the demo role switch ([ADR 0007](adr/0007-demo-role-switching.md)). The workspace comes from the visitor's session.

| Demo step | Command | Context | Ledger effect | Main event |
|---|---|---|---|---|
| 1. Record intake of 10 sheets | `POST /inventory/lots` | Inventory | +10 sheets at warehouse | `IntakeRecorded` |
| 2. Import O-101, O-102 | `POST /ordering/imports` | Ordering | — | `OrderImported` |
| 2. Approve them | `POST /ordering/orders/{id}/approve` | Ordering | — | `OrderApproved` |
| 3. Create the cutting job | `POST /planning/cutting-jobs` | Planning | — | `CuttingJobCreated` |
| 3. Get a layout | `POST /planning/cutting-jobs/{id}/solve` → `202` | Planning | — | `SolveRequested`, later `LayoutCandidateReady` |
| 3. Release the layout | `POST /planning/cutting-jobs/{id}/release` | Planning | — | `LayoutReleased` |
| 3. Reserve 2 sheets | Planning calls Inventory `reserve` after the release commits (same request, its own transaction) | Inventory | — (a claim, not a movement) | `StockReserved` |
| 4. Warehouse dispatches | `POST /ledger/transfers`, then `POST /inventory/reservations/{id}/issue` with the transfer | Inventory, Stock Ledger | −2 warehouse, +2 in transit; the reservation becomes issued | `StockIssued`, `TransferDispatched` |
| 4. Station receives | `POST /ledger/transfers/{id}/receive` | Stock Ledger | −2 in transit, +2 guillotine input | `TransferReceived` |
| 5. Report the cut | `POST /production/reports` (a cut at the guillotine station) | Production | −2 sheets consumed; +8 panels, +6 blanks at guillotine output; +1 scrap strip, straight to the scrap location | `ProductionReported` |
| 6. Move panels to folding | `POST /ledger/transfers`, dispatch, then receive | Stock Ledger | 8 A: guillotine output → in transit → folding input | `TransferDispatched`, `TransferReceived` |
| 6. Fold panels | `POST /production/reports` (a fold at the folding station) | Production | 8 A: folding input → folding output | `ProductionReported` |
| B. Revise O-101 (8 → 6) at folding | `POST /ordering/imports`, `POST /ordering/orders/{id}/revisions/2/approve`, `POST /coordination/tasks/{id}/claim`, `GET /planning/work-order-revisions/proposal`, then `POST /planning/work-order-revisions` | Ordering, Coordination, Production | 8 A at folding input split into 6 A and 2 surplus, nothing moves | `OrderRevisionImported`, `OrderRevisionApproved`, `TaskClaimed`, `WorkOrderRevisionReleased` |
| B. Folding acknowledges | `POST /coordination/tasks/{id}/acknowledge` | Coordination | — | `TaskResolved` |
| B. Keep surplus as general stock | `POST /coordination/tasks/{id}/claim`, then `POST /production/surplus-groups/{id}/decision` | Coordination, Production | — (the 2 stay at folding input, out of O-101's demand) | `TaskClaimed`, `TaskResolved`, `SurplusDecided` |
| 6. Place panels and blanks | `POST /ledger/transfers` for each, dispatch, then receive | Stock Ledger | 8 A and 6 B → in transit → finished goods | `TransferDispatched`, `TransferReceived` |
| 7. Trace | `GET /production/lineage?order=O-101` | Production | — | — |

The balance-table test checks every location after each command that touches the ledger, including in-transit stock and free sheets ([Two-Order Guillotine Scenario](<../vault/concepts/Two-Order Guillotine Scenario.md>)).

**Release, then reserve.** Release and reservation are two transactions. If Inventory refuses the reservation, the release stands and the work order is visibly *awaiting reservation*. It can't start until a reservation succeeds ([Reservation](<../vault/concepts/Reservation.md>), [ADR 0004](adr/0004-reservations-are-claims.md)).

**Reports name a station.** A cut or fold report carries a station id, and the server finds the station's locations. An unknown station is refused with 404 `station-not-found`, and one that doesn't perform the operation with 422 `operation-not-at-station`. The sheets must have been sent to and have arrived at that station's input, and the parts to fold must lie there. `ProductionReported` version 3 carries the station id; versions 1 and 2 stay readable.

**Issue against a reservation.** Reserved raw stock is dispatched only through Inventory's `issueAgainstReservation`, never by calling the ledger's dispatch directly. In one unit of work it checks the reservation, binds the actual lot, marks the reservation issued, and calls the Stock Ledger's published dispatch operation. Each context writes only its own tables, and both contexts' rows and outbox events commit or roll back together. Creating the transfer request stays a separate Stock Ledger command.

A visitor starts with `GET /session`, which gives them a server-side session in the current demo workspace, or moves theirs to its replacement after a reset; demo mode is the only way in until accounts exist ([ADR 0022](adr/0022-self-hosted-accounts-and-sessions.md)). `pnpm db:seed <env>` creates the demo workspace and its plant where `SEED_ALLOWED` is set, and `pnpm db:reset <env>` replaces it there: a freshly seeded workspace, then the old one retired with a `WorkspaceRetired` event on the `workspace` topic, so open tabs rejoin and reload; solver workers skip queued solves of a retired workspace ([ADR 0015](adr/0015-workspace-scoped-data.md), [runbook](runbooks/demo-reset.md)). Queries used by the screens: `GET /inventory/lots`, `GET /ledger/locations`, `GET /ledger/balances`, `GET /ordering/orders`, `GET /planning/cutting-jobs/{id}` (with candidates and solve status), `GET /production/lineage`, `GET /production/surplus-groups`, `GET /production/stations` (the operator picks theirs; the browser remembers its code, not its id, which a demo reset replaces), `GET /coordination/inbox` (a role's open tasks and alerts; the operator's asks for their station's and those that name none), `GET /coordination/tasks` (every open task, for the supervisor's waiting times) and `GET /ordering/orders/{id}/timeline` (the order's steps with role and time, read from the outbox events that reference it, its items, work orders, part groups and their tasks; no table of its own).

## 5. Solve-job flow

```mermaid
sequenceDiagram
  participant UI as Planner view
  participant API as api
  participant DB as postgres
  participant W as solver-worker
  participant S as PackingSolver (child)
  UI->>API: POST /planning/cutting-jobs/{id}/solve (Idempotency-Key, options)
  API->>DB: tx: snapshot demand, stock and profile; insert solve_job (queued) + outbox SolveRequested
  API-->>UI: 202 Accepted {jobId}
  DB--)W: NOTIFY solve_job
  W->>DB: claim: SELECT … FOR UPDATE SKIP LOCKED; set running + lease + new attempt token
  W->>S: spawn with memory limit, hard cap; stream log
  S-->>W: improvements (certificate rewritten on each)
  W->>W: quiet-period stop, or cap, or solver finishes
  W->>W: validate certificate independently (solver-adapter)
  W->>DB: tx, only if the attempt token still matches: insert layout_candidate; solve_job done (stop reason, solver commit); outbox LayoutCandidateReady
  Note over DB: events numbers the event (publication_seq)
  DB--)UI: events emits to room job:{id} via the Socket.IO postgres adapter → LayoutCandidateReady
  UI->>API: GET /planning/cutting-jobs/{id}
```

- **Options per request**, with defaults by job size ([Quiet-Period Stop](<../vault/concepts/Quiet-Period Stop.md>)):
  - stop method (`auto`, `quiet` or `fixed`)
  - time budget, and the minimum run time for large jobs
  - interactive or background mode
  - search extras: the unlimited-stages fallback and the sheet-mix re-solve (not yet: each needs a model change first, #244)
  - memory: 1 GiB by default, or the request's `memoryMb` (2 GiB by default for unlimited stages: not yet, it comes with unlimited stages, #244)
- **Cutting constraints** (stages, first-cut direction, kerf, trims) come from the cutting-profile revision, not from the request.
- **Failure handling.** A lease expires if a worker dies, and the job requeues, with capped attempts. Each claim issues a new attempt token. Lease renewal and completion are conditional on the current token, so a worker that lost its lease can't renew it or save a result. A run that ends early keeps its best valid layout and records why it ended. Only "no valid layout" fails the job. No stock is touched at any point ([ADR 0005](adr/0005-solver-behind-validated-adapter.md)).
- **The demo's precomputed layout** is a `layout_candidate` with `source = precomputed`. PackingSolver's pinned certificate ships with `solver-adapter`; when a new cutting job's sheet, profile and demand match it exactly, it becomes the job's first candidate, validated the same way as a live result. "Re-solve" queues a normal solve job ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)).
- **The solver commit** is pinned and recorded with every candidate ([Solver Version Pin](<../vault/concepts/Solver Version Pin.md>)).
- **Release A's runner** (#34):
  - An idle worker polls the queue every `SOLVER_POLL_MS` (1 s) rather than waiting for `NOTIFY`.
  - Each solve's memory limit, which PackingSolver enforces itself, is the request's `memoryMb` (256–2048) or the worker's `SOLVER_MEMORY_MB` (1024). The container's `mem_limit` (`SOLVER_WORKER_MEMORY`, 2560m by default: 2048 × `SOLVER_CONCURRENCY` 1 + 512 for Node) caps all its solves together. A `memoryMb` above (limit − 512) ÷ `SOLVER_CONCURRENCY` is refused (`422 solve-memory-too-large`), so one solve can't get the worker and its other solves OOM-killed; the api reads the same two settings, and a worker fails such a job rather than run it. A worker whose `SOLVER_MEMORY_MB` is above that share, or whose `SOLVER_WORKER_MEMORY` Compose wouldn't read, refuses to start; so does an api with a bad `SOLVER_WORKER_MEMORY`. Agent slots keep 1536m (1 GiB per solve).
  - The cap is the request's `timeLimitSeconds` if the planner set one, otherwise the job's size class (120, 300 or 900 s, Quiet-Period Stop). The worker kills the solver 15 s past the cap, or when the quiet-period rule says the search went quiet.
  - With `auto`, the request's `minimumSeconds` replaces the size class's minimum run. `quiet` and `fixed` have no minimum run, so a `minimumSeconds` with them, or one longer than the cap (`timeLimitSeconds`, or else the size class's), is refused (`422 solve-settings-conflict`) rather than cut short.
  - A crash keeps the last certificate if it passes validation (stop reason `crashed`); after any stop but a quiet one or a clean exit, an invalid certificate may be half-written, so the attempt is retried instead of failing the job.
  - Timings and peak memory (#124): the attempt that ends a job, done or failed, stores on `solve_job` its run time and time to the first layout (worker's clock, `run_seconds`, `first_layout_seconds`), the memory limit it ran under (`memory_limit_mb`) and the solver's peak resident memory (`peak_memory_mb`). The peak is the solver process's own kernel high-water mark (`VmHWM` in `/proc/<pid>/status`), read as the solver starts, on every line it prints, every 250 ms and once just before the worker kills it, so it is a **floor**: growth in the last moments before a solver exits by itself can go unseen, and the web app shows it as "≥ N MB". It is per process, unlike the container's cgroup counters (Node and every other solve), and `/usr/bin/time` would be killed in the solver's place by the quiet-period stop. It is null when the solver ran under a wrapper (docker, a shell, as in tests). Every attempt, retries included, also logs one JSON line (`event: solve-attempt`) with the job id, attempt number, outcome and the same four figures, even when saving its result fails.
  - A worker shutting down gives its jobs back without counting the attempt. A solver binary that won't start stops the worker claiming and fails its health check.
  - Kerf goes to the solver as `--cut-thickness` and the edge trim, the same on every edge, in its bins' trim columns. Validation checks, in whole solver units, that slices lie a kerf apart and that no piece lies in the trim (how the solver writes both: `packages/solver-adapter/test/fixtures/README.md`). Each trimmed edge becomes a scrap strip of the layout, the two along the first cuts the sheet's full length and the other two between them, and the offcuts beside them shrink by the trim ([Scrap Record Shape](<../vault/decisions/Scrap Record Shape.md>)); the kerf is dust. A profile whose kerf or trim is finer than the solver's 0.1 mm is refused (`profile-not-supported`), as is a trim that leaves no room on the lot's sheets for an item in any orientation it may take.
  - The live solve runs in CI's separate, non-required Live solve job (`pnpm test:live`).

## 6. Cross-cutting concerns

| Concern | How |
|---|---|
| **Transactions** | Stock-changing commands run `SERIALIZABLE` with automatic retry on `40001`. A command that calls another context's command shares one unit of work from `platform`: the outermost handler opens, commits and retries it, and joined handlers never retry on their own. Queue claims run `READ COMMITTED` with `SKIP LOCKED`. No external calls inside a transaction ([ADR 0011](adr/0011-serializable-stock-commands.md)). |
| **Idempotency** | `platform.idempotency_key` stores (workspace, key, request hash, response), written inside the command's own unit of work, so racing duplicates run once. An interceptor only reads the key and route; the request hash covers the method, the route template with its target ids, and the parsed command. A repeat returns the stored response, a refusal included; the same key with a different hash is rejected with `422`, so a key reused for another transfer can't return the first transfer's result ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)). |
| **Events** | Outbox rows commit with the change. A single outbox publisher, held by an advisory lock, takes committed rows that have no `publication_seq` yet and numbers them in one transaction. It keeps no id watermark, so a transaction that commits late is numbered later instead of skipped, and a restarted publisher finds whatever is still unnumbered. This is publication order, not commit order. Each consumer reads in `publication_seq` order and commits its checkpoint with its own database effects. Handlers are at-least-once and deduplicate by `outbox_event.id` ([ADR 0006](adr/0006-transactional-outbox.md)). |
| **Live updates** | Socket.IO, WebSocket transport only. `events` is the only sender: a live-delivery consumer with its own checkpoint sends each numbered event to its rooms (`<workspace>:<topic>`; topics `stock`, `orders`, `coordination`, `workspace`, `jobs` (the job list: created and released), `job:<id>`) as the Socket.IO postgres adapter's broadcast message, with `pg_notify` in the transaction that advances the checkpoint, so it goes out exactly when the checkpoint commits, and the adapter reaches every replica. A failed pass sends nothing and is retried; clients still drop duplicates. Each event's topics are stored with it when it is recorded. An event too large for one `NOTIFY` stops delivery, after the events before it, and fails the `events` health check until an operator skips it ([runbook](runbooks/live-delivery.md)). To subscribe or resume, the client joins the room and buffers first; the gateway then fixes a boundary, replays from the client's cursor up to it, and the client applies the buffered events above it before going live. A replica that loses its adapter connection disconnects its sockets at once, and the client reconnects explicitly and replays ([ADR 0013](adr/0013-websocket-live-updates.md)). |
| **Sessions** | The `shearpath_session` cookie holds a random 256-bit token (`HttpOnly`, `SameSite=Lax`, host-only, `Secure` unless `SESSION_COOKIE_SECURE=false` as on the local stack); `auth.session` stores only its SHA-256 hash, with the workspace, the user (none for a demo visitor), whether the device is shared, and when it was created, last used (written at most once a minute) and revoked. A session ends `SESSION_MAX_AGE_HOURS` (12) after creation. Only `shearpath_auth` reaches sessions; `shearpath_app` has no grant on the `auth` schema. A shared device's session also ends after `SESSION_IDLE_MINUTES` (15) unused, and a disabled account's at once. `POST /session/sign-in` (username, password, shared device by default) opens a new session in the account's workspace; `POST /session/sign-out` revokes it and disconnects its sockets on every replica. With a temporary password, the session may only `POST /session/password` (`403 password-change-required` elsewhere, REST and live); a password change ends every session of the account. An account in several workspaces signs in to a session with no workspace and picks one with `POST /session/workspace` (`403 workspace-choice-required` until then), which also switches workspace later without the password; each pick or switch is a new session. `DEMO_MODE` (off unless set; on in local runs and staging, refused at startup in prod): with it on, a missing, forged, expired or revoked cookie gets `400 workspace-required`, and `GET /session` silently issues a new demo session; a demo session on a retired workspace moves to the current demo one. With it off, they get `401 session-required` and the web app shows its sign-in page. A signed-in session on a retired or unknown workspace gets `401` from `GET /session` in either mode, and never moves. State-changing requests (and the WebSocket handshake) whose `Origin` isn't the app's own host are refused with `403 cross-origin` ([ADR 0022](adr/0022-self-hosted-accounts-and-sessions.md)). |
| **Workspace scoping** | The session fixes the visitor's workspace. A NestJS guard resolves it once per request, and Socket.IO middleware once per connection, never from a header or the handshake. A retired workspace is refused with `409 workspace-retired`, so the UI reloads into the new one. Repositories require the workspace, and row-level security backs it up ([ADR 0015](adr/0015-workspace-scoped-data.md)). |
| **Roles** | Every request names the role it acts in, in the `Acting-Role` header; the web app sends the role switch's choice (in web-next, the role of the view the URL shows). Each endpoint declares the roles that may call it (`@Roles()`), and the guard refuses a missing or unknown role (`403 role-required`), one the session doesn't hold (`403 role-not-held`) and one the endpoint doesn't allow (`403 role-not-allowed`), after the session and workspace checks. A demo session holds planner, warehouse, operator and supervisor, not administrator; a signed-in one holds its account's roles in the session's workspace, and the role switch offers only those ([ADR 0007](adr/0007-demo-role-switching.md), [ADR 0022](adr/0022-self-hosted-accounts-and-sessions.md)). The table, checked against every endpoint by `apps/api/test/roles.test.ts`: reads, for any business role; the inbox, only the acting role's own; planner: imports, order and revision decisions, cutting jobs (create, solve, release, reserve), work order revisions, surplus decisions; warehouse: intake, issuing reservations, creating and dispatching transfers; warehouse or operator: receiving a transfer; operator: production reports, acknowledging changed instructions; claiming a task: planner, warehouse or operator, and only in the task's own role; supervisor: reads only; administrator: their workspace's members (`/admin/members`), in the web app's Admin view, which has no live topics. `subscribe` checks the session again, refuses a topic in a role the session doesn't hold, then applies the live topic rules. A socket's session ending (sign-out, expiry, a disabled account) disconnects it. |
| **Errors** | Problem details with stable domain codes. Domain refusals record nothing except the idempotency key with its problem response. OpenAPI component names come from the DTO class names. |
| **Observability** | Structured JSON logs to stdout with request id, workspace, role, command and outcome. Health endpoints per service. Solve jobs record timings, stop reason and peak memory. |
| **Data access** | Raw SQL through node-postgres with `platform`'s `sql` tagged template, rows parsed with zod, transactions from `platform` ([ADR 0018](adr/0018-raw-sql-with-postgres-js.md)). |
| **Schema evolution** | Reversible dbmate migrations, applied by a person to dev, then staging, then prod, with a backup before and a testing phase after each. Migrations go in per batch; on failure, only the migrations the batch actually added are reversed, newest first. New code deploys only after its batch passes on that environment: `pnpm deploy:check <env>` requires the exact target schema, and the startup check requires the build's full set of migrations but allows newer compatible ones. In prod a migration may only add what the running code tolerates ([ADR 0019](adr/0019-manual-reversible-migrations-with-dbmate.md)). Events carry a schema version, and old fixtures must keep loading ([Contract Evolution](<../vault/concepts/Contract Evolution.md>)). |

## 7. Testing strategy

| Level | What | Where it runs |
|---|---|---|
| Unit | Domain rules in each context: conservation, free quantity, transfer states, revisions | `pnpm test`, no database |
| Integration | Command handlers and every repository query against a real PostgreSQL, each test in its own workspace, each test file in a scratch database migrated from empty by `@shearpath/db`'s harness (a clone of a migrated template once that gets slow), each package's tests in `test/integration/`. Vitest, whose own transform emits NestJS's decorator metadata | `pnpm test:integration`, Compose Postgres (every `docker compose run` with `--no-deps`), locally and in CI |
| Database rules | Row-level security hides other workspaces; ledger lines can't be updated or deleted; negative balances are rejected; the app role can't bypass row-level security | integration |
| Migrations | All migrations apply from empty; each one survives a round trip (apply, reverse, compare the schema, apply again); `db/schema.sql` matches what the migrations produce; a batch whose later migration fails is reversed only as far as it got | CI |
| **Balance-table scenario** | The demo's 7 steps through the REST API, checking the [balance table](<../vault/concepts/Two-Order Guillotine Scenario.md>) after each step. **The first gate: release A is done when it passes.** | CI and staging |
| Concurrency | Two reservations racing for the last sheet; duplicate transfer confirmations; simultaneous task claims; an issue racing a cancellation of the same reservation; two consumptions of the last stock while screen projections lag; each with exactly one winner | integration |
| Delivery and recovery | An event that commits after a later-numbered one is still delivered to every consumer and to WebSocket replay; an outbox publisher killed mid-batch and restarted gives every event exactly one `publication_seq`; an expired solve attempt can't renew or publish after another attempt claims the job; a demo reset during a running solve leaves the new workspace clean and the old one fenced; an event arriving during replay or during subscription setup reaches the client exactly once and in order; a sender crash before the emit or before the checkpoint commits still delivers the event; adapter loss with browser sockets connected forces a replay | integration |
| Contracts | OpenAPI generated from the schemas matches the committed spec; the generated client compiles against `web-next` (its types are generated from openapi.json before each typecheck and build) | CI |
| Solver adapter | Certificate parsing and validation fixtures, plus the [real-case benchmark](../benchmarks/real-cases/README.md) as a regression check (no job may use more area than recorded) | CI (a fast subset) and nightly (full) |
| End to end | Role views through the demo, in a browser | against staging |
| Environment checks | After each migration and deploy: the schema matches `db/schema.sql`, then `pnpm verify:dev` (full suite), `verify:staging` (reset, balance-table scenario, end to end) or `verify:prod` (read-only smoke checks) | each environment, run by a person |

CI runs the same Turborepo pipeline as local development, with capped concurrency.

## 8. Open items

- **Authentication for prod** ([#37](https://github.com/Avi-E-Koenig/shearpath/issues/37)). Release A's role switching is not security. Prod must have real authentication before it holds real data. [ADR 0022](adr/0022-self-hosted-accounts-and-sessions.md) records the decision: self-hosted accounts and sessions, with staging keeping the open demo. Accounts, memberships, the first administrator's bootstrap ([runbook](runbooks/accounts.md)), password sign-in and sign-out, temporary-password and password changes, the workspace picker and switcher, demo mode as a setting, and the administrator's member endpoints and the web app's Admin view over them, the host commands to disable or delete an account, and sign-in throttling exist.
- Data access, migrations, database roles and the backend framework were settled before the skeleton (ADRs 0017–0020). The reverse proxy is nginx, chosen as the established, explicit option. Its TLS setup waits for a host. The api takes the client's address, for sign-in throttling (#181), from the last `TRUST_PROXY_HOPS` entries of `X-Forwarded-For`: 1, for nginx. A host that puts a load balancer or TLS terminator in front of nginx must raise it by one per proxy, or every client shares that proxy's address and 30 failures from anyone refuse everyone's sign-in.
- **Per-visitor sandboxes:** before release C ([ADR 0015](adr/0015-workspace-scoped-data.md)).

## 9. Next: discovery, then the walking skeleton

The NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38)) proved every integration above end to end. Its keep and change verdicts, and the surprises behind them, are in [its README](../spikes/nest-discovery/README.md); each change is carried into the ADRs and this document. Its draft migration runbook ([RUNBOOK.md](../spikes/nest-discovery/RUNBOOK.md)) became [the migration runbook](runbooks/migrations.md). Next is the walking skeleton.

A thin end-to-end slice that proves this design. It covers:
- `docker compose up` on a fresh machine
- one workspace, seeded with the two-order scenario
- every step of the demo through the real REST commands, the precomputed layout plus one live re-solve, and WebSocket updates
- the balance-table test passing in CI.

Each piece is minimal but real. The skeleton also checks issue #26, step 6: the solver runs under Compose.
