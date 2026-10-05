# Shearpath — Architecture (release A)

How release A is built and run. [design.md](design.md) explains *what* the system models and why: contexts, the stock ledger, reservations, the solver adapter. This document explains *how*: processes, code layout, storage, APIs and the cross-cutting rules. Each decision links to its record in [docs/adr](adr/README.md). Tracked in [#33](https://github.com/Avi-E-Koenig/shearpath/issues/33).

## 1. Runtime and deployment

Everything runs in Docker under one Compose file, on any Docker host. The hosting choice is deferred ([ADR 0008](adr/0008-docker-everywhere-host-deferred.md)).

```mermaid
flowchart LR
  browser["Browser<br/>role views"] -- "HTTPS: /, /api, /ws" --> proxy["proxy<br/>(reverse proxy)"]
  proxy --> web["web<br/>Vue 3 static build"]
  proxy -- "REST /api/v1" --> api["api<br/>commands, queries,<br/>WebSocket gateway"]
  proxy -- "WebSocket /ws" --> api
  api <--> db[("postgres<br/>data, ledger, outbox,<br/>solve queue")]
  events["events<br/>outbox processor"] <--> db
  worker["solver-worker ×N<br/>PackingSolver child processes"] <--> db
  migrate["migrate<br/>(one-shot)"] --> db
  db -. "LISTEN/NOTIFY" .-> api
  db -. "LISTEN/NOTIFY" .-> worker
```

| Service | Image | Role | Scales |
|---|---|---|---|
| `proxy` | reverse proxy | TLS and routing: `/` to `web`; `/api` and `/ws` to `api` (with WebSocket upgrade) | 1 |
| `web` | `apps/web` | Static Vue 3 build | 1 |
| `api` | `apps/api` | REST commands and queries ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)), plus the WebSocket gateway ([ADR 0013](adr/0013-websocket-live-updates.md)). Never runs the solver. | replicas, stateless |
| `events` | `apps/api`, separate command | Outbox dispatcher and consumers: numbers committed events in publication order, updates screen projections, creates tasks and notifications, feeds gateway wake-ups ([ADR 0006](adr/0006-transactional-outbox.md)) | 1, enforced by an advisory lock (one checkpoint per consumer) |
| `solver-worker` | `apps/solver-worker` | Claims solve jobs and runs each as a PackingSolver child process ([ADR 0010](adr/0010-solver-workers-with-postgres-queue.md)) | replicas; `SOLVER_CONCURRENCY` solves each |
| `postgres` | PostgreSQL | All state: business data, ledger, outbox, solve queue | 1 |
| `migrate` | `apps/api`, separate command | Runs schema migrations, then exits. Other services start after it succeeds. | one-shot |

**Environments** ([ADR 0014](adr/0014-staging-and-prod-environments.md)). The same Compose file runs **staging** and **prod**, with different environment files:

| | Staging | Prod |
|---|---|---|
| Deploys | the `staging` branch | tagged releases from `main` |
| Data | the demo, seeded; reset replaces the workspace | real data, never seeded, reset or purged |
| Database and volumes | its own | its own |

**Configuration** comes only from environment variables and secrets: database URL, public URL, `DEMO_MODE`, `SEED_ALLOWED`, solver limits and `SOLVER_CONCURRENCY`. Data lives in named volumes. All logs go to stdout.

## 2. Code structure

One TypeScript monorepo, managed with pnpm workspaces and Turborepo ([ADR 0016](adr/0016-pnpm-turborepo-monorepo.md)), on Node 24.

```text
apps/
  api/              REST + WebSocket gateway; also the `events` and `migrate` commands
  solver-worker/    job claiming, child-process runner, limits, quiet-period stop
  web/              Vue 3 role views (planner, warehouse, operator, supervisor)
packages/
  contracts/        REST and WebSocket schemas (zod): source of OpenAPI and the typed client
  platform/         workspace scoping, transactions with retry, idempotency, outbox, logging
  stock-ledger/     shared kernel: locations, ledger lines, transfers, balances
  ordering/         import, validation, approval, order items and revisions
  planning/         work orders, routes, cutting profiles, cutting jobs, solve jobs, layouts
  inventory/        lots, receipt, reservations, issue, free quantity
  production/       runs, production reports, part groups, lineage, variance
  coordination/     tasks and notifications (minimal in release A; full in B)
  solver-adapter/   instance building, certificate parsing, independent validation
benchmarks/         public and real-case layout data (fixtures for solver-adapter)
spikes/             throwaway experiments, outside the build graph
```

**Inside a context package**, in three layers:
- `domain/`: pure types and rules, with no I/O. Unit-tested.
- `application/`: command and query handlers. They open a unit of work, or join the caller's, then call the domain, write their own context's rows (ledger lines, balances, outbox events), and return the result. Only the outermost unit of work commits and retries ([ADR 0011](adr/0011-serializable-stock-commands.md)).
- `infrastructure/`: SQL repositories and mappings.

**Dependency rules**, enforced by a lint rule:
- A context may depend on `platform`, `stock-ledger` and `contracts`, and on another context's **published API only**: its exported command and query functions and its event types, never its tables or internals. This is how [the context map](../GLOSSARY-MAP.md) relationships become code: for example, Planning calls Inventory's `reserve` command.
- `apps/*` assemble packages. Packages never import apps.
- `solver-adapter` knows nothing about the database. The worker and Planning both use it.

## 3. Persistence

One PostgreSQL database per environment, with one **schema per context**: `ordering`, `planning`, `inventory`, `production`, `ledger`, `coordination` and `platform`. A context's tables are written only by that context's package.

**Every business table** carries `workspace_id`, which leads or is included in every key and index. PostgreSQL row-level security on `workspace_id` backs up the scoping in the data layer ([ADR 0015](adr/0015-workspace-scoped-data.md)).

Release A tables (a sketch; the walking skeleton turns it into migrations):

| Schema | Tables | Notes |
|---|---|---|
| `platform` | `workspace`, `idempotency_key`, `outbox_event`, `consumer_checkpoint` | `outbox_event.id` is the event's identity, used for deduplication. `outbox_event.publication_seq` is assigned by the dispatcher after commit, and is the order for consumers and WebSocket resume (see Events in §6). `workspace` carries `fictional` and `retired_at` for demo replacement ([ADR 0015](adr/0015-workspace-scoped-data.md)) |
| `ledger` | `location`, `stock_txn`, `stock_line`, `transfer`, `balance` | `stock_line` is append-only (no UPDATE or DELETE grants). `balance` is updated in the same transaction as the `stock_line` rows that change it, so stock checks and the non-negative constraints read current numbers. It can still be rebuilt from `stock_line`. Every quantity carries its unit (sheets, pieces, scrap strips) ([ADR 0002](adr/0002-append-only-stock-ledger.md), [ADR 0003](adr/0003-two-sided-transfers.md)) |
| `inventory` | `lot`, `reservation` | free = usable − holds − active reservations ([ADR 0004](adr/0004-reservations-are-claims.md)) |
| `ordering` | `import_batch`, `order`, `order_item_revision`, `external_id_map` | revisions, never edits; upstream ids are kept only in the mapping table |
| `planning` | `cutting_profile_revision`, `work_order_revision`, `route_step`, `cutting_job`, `solve_job`, `layout_candidate`, `layout_release` | `solve_job` is the solver queue (state, lease, attempts, settings, stop reason, solver commit). `layout_candidate.source` is `solver` or `precomputed` ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)) |
| `production` | `run`, `production_report`, `part_group`, `lineage_link` | input is consumed once per run; each order gets its own part group |
| `coordination` | `task`, `notification` | release A: shortfall alerts and revision notices only |

**Authoritative numbers stay inside the command.** `ledger.balance` and the reservation totals behind free quantity are written by the stock command itself, in its transaction, and every stock check reads them there. No command decides anything from an asynchronous projection.

**Projections** (read models for screens) are updated by the `events` consumers from the outbox, and may lag a moment behind. Because they can be rebuilt by replay, a projection bug is fixed by fixing the code and replaying.

## 4. API surface for the release A demo

The REST paths are versioned (`/api/v1/<context>/…`). Every command takes an `Idempotency-Key`, and errors are problem details with stable codes ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)). The calling role comes from the demo role switch ([ADR 0007](adr/0007-demo-role-switching.md)). The workspace comes from the visitor's session.

| Demo step | Command | Context | Ledger effect | Main event |
|---|---|---|---|---|
| 1. Receive 10 sheets | `POST /inventory/lots` | Inventory | +10 sheets at warehouse | `LotReceived` |
| 2. Import O-101, O-102 | `POST /ordering/imports` | Ordering | — | `OrderImported` |
| 2. Approve them | `POST /ordering/orders/{id}/approve` | Ordering | — | `OrderApproved` |
| 3. Create the cutting job | `POST /planning/cutting-jobs` | Planning | — | `CuttingJobCreated` |
| 3. Get a layout | `POST /planning/cutting-jobs/{id}/solve` → `202` | Planning | — | `SolveRequested`, later `LayoutCandidateReady` |
| 3. Release the layout | `POST /planning/cutting-jobs/{id}/release` | Planning | — | `LayoutReleased` |
| 3. Reserve 2 sheets | Planning calls Inventory `reserve` after the release commits (same request, its own transaction) | Inventory | — (a claim, not a movement) | `StockReserved` |
| 4. Warehouse dispatches | `POST /ledger/transfers`, then `POST /inventory/reservations/{id}/issue` with the transfer | Inventory, Stock Ledger | −2 warehouse, +2 in transit; the claim becomes allocated in-transit stock | `StockIssued`, `TransferDispatched` |
| 4. Station receives | `POST /ledger/transfers/{id}/receive` | Stock Ledger | −2 in transit, +2 guillotine input | `TransferReceived` |
| 5. Report the cut | `POST /production/reports` | Production | −2 sheets consumed; +8 panels, +6 blanks at output; +1 scrap strip | `ProductionReported` |
| 6. Fold panels, place blanks | `POST /production/reports` (folding); `POST /ledger/transfers` (to finished goods) | Production, Stock Ledger | WIP to finished goods | `ProductionReported`, `TransferReceived` |
| 7. Trace | `GET /production/lineage?order=O-101` | Production | — | — |

**Release, then reserve.** Release and reservation are two transactions. If Inventory refuses the reservation, the release stands and the work order is visibly *awaiting reservation*. It can't start until a reservation succeeds ([Reservation](<../vault/concepts/Reservation.md>), [ADR 0004](adr/0004-reservations-are-claims.md)).

**Issue against a reservation.** Reserved raw stock is dispatched only through Inventory's `issueAgainstReservation`, never by calling the ledger's dispatch directly. In one unit of work it checks the reservation, binds the actual lot, converts the claim into an allocation, and calls the Stock Ledger's published dispatch operation. Each context writes only its own tables, and both contexts' rows and outbox events commit or roll back together. Creating the transfer request stays a separate Stock Ledger command.

Queries used by the screens: `GET /inventory/lots`, `GET /ledger/balances`, `GET /ordering/orders`, `GET /planning/cutting-jobs/{id}` (with candidates and solve status), `GET /production/lineage`. The staging-only demo reset is `POST /platform/workspaces/{id}/reset`. It replaces the demo workspace with a freshly seeded one instead of deleting rows, and is refused unless `SEED_ALLOWED` ([ADR 0015](adr/0015-workspace-scoped-data.md)).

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
  DB--)API: NOTIFY outbox
  API--)UI: WebSocket job:{id} → LayoutCandidateReady
  UI->>API: GET /planning/cutting-jobs/{id}
```

- **Options per request**, with defaults by job size ([Quiet-Period Stop](<../vault/concepts/Quiet-Period Stop.md>)):
  - stop method (`auto`, `quiet` or `fixed`)
  - time budget, and the minimum run time for large jobs
  - interactive or background mode
  - search extras: the unlimited-stages fallback and the sheet-mix re-solve
  - memory: 1 GiB by default, 2 GiB for unlimited stages
- **Cutting constraints** (stages, first-cut direction, kerf, trims) come from the cutting-profile revision, not from the request.
- **Failure handling.** A lease expires if a worker dies, and the job requeues, with capped attempts. Each claim issues a new attempt token. Lease renewal and completion are conditional on the current token, so a worker that lost its lease can't renew it or save a result. A run that ends early keeps its best valid layout and records why it ended. Only "no valid layout" fails the job. No stock is touched at any point ([ADR 0005](adr/0005-solver-behind-validated-adapter.md)).
- **The demo's precomputed layout** is a `layout_candidate` with `source = precomputed`, loaded by the seed and validated the same way. "Re-solve" queues a normal solve job ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)).
- **The solver commit** is pinned and recorded with every candidate ([Solver Version Pin](<../vault/concepts/Solver Version Pin.md>)).

## 6. Cross-cutting concerns

| Concern | How |
|---|---|
| **Transactions** | Stock-changing commands run `SERIALIZABLE` with automatic retry on `40001`. A command that calls another context's command shares one unit of work from `platform`: the outermost handler opens, commits and retries it, and joined handlers never retry on their own. Queue claims run `READ COMMITTED` with `SKIP LOCKED`. No external calls inside a transaction ([ADR 0011](adr/0011-serializable-stock-commands.md)). |
| **Idempotency** | `platform.idempotency_key` stores (workspace, key, request hash, response). The request hash covers the method, the canonical route with its target id, and the body. A repeat returns the stored response; the same key with a different hash is rejected, so a key reused for another transfer can't return the first transfer's result. |
| **Events** | Outbox rows commit with the change. A single dispatcher, held by an advisory lock, takes committed rows that have no `publication_seq` yet and numbers them in one transaction. It keeps no id watermark, so a transaction that commits late is numbered later instead of skipped, and a restarted dispatcher finds whatever is still unnumbered. This is publication order, not commit order. Each consumer reads in `publication_seq` order and commits its checkpoint with its own database effects. Handlers are at-least-once and deduplicate by `outbox_event.id` ([ADR 0006](adr/0006-transactional-outbox.md)). |
| **Live updates** | The WebSocket gateway in `api` subscribes clients to topics within their workspace and role. It replays from `publication_seq` on reconnect, and is woken by `LISTEN/NOTIFY` ([ADR 0013](adr/0013-websocket-live-updates.md)). |
| **Workspace scoping** | Each request resolves its workspace once. Repositories require it, and row-level security backs it up ([ADR 0015](adr/0015-workspace-scoped-data.md)). |
| **Roles** | The demo role is chosen in the UI and sent with each request. It shapes the views and allowed actions but is not security ([ADR 0007](adr/0007-demo-role-switching.md)). |
| **Errors** | Problem details with stable domain codes. Domain refusals record nothing. |
| **Observability** | Structured JSON logs to stdout with request id, workspace, role, command and outcome. Health endpoints per service. Solve jobs record timings, stop reason and peak memory. |
| **Schema evolution** | Migrations run first on staging, then on prod. Events carry a schema version, and old fixtures must keep loading ([Contract Evolution](<../vault/concepts/Contract Evolution.md>)). |

## 7. Testing strategy

| Level | What | Where it runs |
|---|---|---|
| Unit | Domain rules in each context: conservation, free quantity, transfer states, revisions | `pnpm test`, no database |
| Integration | Command handlers against a real PostgreSQL, each test in its own workspace, so tests run in parallel | `pnpm test:integration`, Compose Postgres |
| **Balance-table scenario** | The demo's 7 steps through the REST API, checking the [balance table](<../vault/concepts/Two-Order Guillotine Scenario.md>) after each step. **The first gate: release A is done when it passes.** | CI and staging |
| Concurrency | Two reservations racing for the last sheet; duplicate transfer confirmations; simultaneous task claims; an issue racing a release of the same reservation; two consumptions of the last stock while screen projections lag; each with exactly one winner | integration |
| Delivery and recovery | An event that commits after a later-numbered one is still delivered to every consumer and to WebSocket replay; a dispatcher killed mid-batch and restarted gives every event exactly one `publication_seq`; an expired solve attempt can't renew or publish after another attempt claims the job; a demo reset during a running solve leaves the new workspace clean and the old one fenced | integration |
| Contracts | OpenAPI generated from the schemas matches the committed spec; the generated client compiles against `web` | CI |
| Solver adapter | Certificate parsing and validation fixtures, plus the [real-case benchmark](../benchmarks/real-cases/README.md) as a regression check (no job may use more area than recorded) | CI (a fast subset) and nightly (full) |
| End to end | Role views through the demo, in a browser | against staging |

CI runs the same Turborepo pipeline as local development, with capped concurrency.

## 8. Open items

- **Authentication for prod.** Release A's role switching is not security. Prod must have real authentication before it holds real data. That needs an ADR before the first prod deployment.
- **Data access and migration tooling** (query builder or ORM, migration runner): chosen and recorded in the walking skeleton.
- **Reverse proxy choice** (for example Caddy or Traefik): chosen in the walking skeleton, with WebSocket upgrades and TLS.
- **Per-visitor sandboxes:** before release C ([ADR 0015](adr/0015-workspace-scoped-data.md)).

## 9. Next: the walking skeleton

A thin end-to-end slice that proves this design. It covers:
- `docker compose up` on a fresh machine
- one workspace, seeded with the two-order scenario
- every step of the demo through the real REST commands, the precomputed layout plus one live re-solve, and WebSocket updates
- the balance-table test passing in CI.

Each piece is minimal but real. The skeleton also checks issue #26, step 6: the solver runs under Compose.
