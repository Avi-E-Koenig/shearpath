---
type: decision
status: accepted
release: A
sources: ["[[Technical Specification]]", "[[Original Draft PRD]]", "[[Solver Packaging Spike]]", "[[NestJS Discovery Spike]]"]
updated: 2026-10-07
---
# Initial Technical Stack

- **Decision:** Accepted (2026-10-05). TypeScript backend on PostgreSQL 18, versioned JSON endpoints, and a Vue 3 + TypeScript frontend with responsive operator and supervisor views. Live updates over Socket.IO on WebSockets, fed by the outbox ([ADR 0013](../../docs/adr/0013-websocket-live-updates.md)); the user chose them over server-sent events to allow later two-way features such as chat. External order transport, solver, label provider and future notification channels sit behind typed boundaries. Never connect the public demo to a real factory system.
- **Engineering decisions:** all recorded as ADRs 0008–0021 ([ADR index](../../docs/adr/README.md)). Only authentication for prod is still open ([#37](https://github.com/Avi-E-Koenig/shearpath/issues/37)).
- **Solver hosting needs** ([[Solver Packaging Spike]]): a host that runs a container and can start a child process. Serverless functions without container support won't fit. Allow long-running jobs (minutes), one solver per physical core, and memory headroom. Run-time CPU and memory for small jobs are trivial.
- **Hosting (2026-10-04, user):** deferred as long as possible. Everything runs in Docker under one Compose file and stays host-agnostic; a host is chosen, with a migration plan, only when the project goes commercial ([ADR 0008](../../docs/adr/0008-docker-everywhere-host-deferred.md)). Solves run in solver worker containers fed by a PostgreSQL job queue, in parallel and scalable by replicas ([ADR 0010](../../docs/adr/0010-solver-workers-with-postgres-queue.md)). This supersedes the 2026-10-03 self-hosted-VM direction.
- **Settled in the release A HLD (2026-10-04):** ADRs 0010–0016 and [architecture.md](../../docs/architecture.md).
- **Settled for the walking skeleton (2026-10-05, user):** NestJS ([ADR 0017](../../docs/adr/0017-nestjs-backend-framework.md)), raw SQL through postgres.js, since 2026-10-15 node-postgres ([ADR 0018](../../docs/adr/0018-raw-sql-with-postgres-js.md)), reversible migrations with dbmate applied by a person per environment ([ADR 0019](../../docs/adr/0019-manual-reversible-migrations-with-dbmate.md)), separate database roles with forced row-level security ([ADR 0020](../../docs/adr/0020-database-roles-and-forced-rls.md)), Socket.IO for live updates (ADR 0013, amended), nginx as the reverse proxy and PostgreSQL 18. The user prefers established, explicit tools. Still open: authentication for prod ([#37](https://github.com/Avi-E-Koenig/shearpath/issues/37)).
- **Settled by the NestJS discovery spike (2026-10-05, user, D1–D14, all as recommended)** ([[NestJS Discovery Spike]]):
  - **Framework and tooling (ADR 0017):** NestJS 12 (ESM only). Vitest's own transform instead of `unplugin-swc`; the apps run through swc. Packages use erasable TypeScript syntax only. OpenAPI component names come from DTO class names.
  - **Workspace scoping (ADRs 0015, 0020):** one SQL function, `platform.current_workspace_id()`, in every policy and default. The workspace comes from the session, for HTTP and sockets alike.
  - **Roles and migrations (ADRs 0019, 0020):**
    - A per-cluster bootstrap creates the roles and grants the migrator `CREATE`, so migrations run wholly as `shearpath_migrator`.
    - A fourth role, `shearpath_events`, numbers and delivers the outbox across workspaces.
    - Forced row-level security covers workspace data.
    - The schema snapshot is a `pg_dump` with owners and grants.
  - **Live updates (ADR 0013):** `events` sends the Socket.IO postgres adapter's message with its own awaited `pg_notify`, replacing the incompatible emitter. The adapter keeps a small node-postgres pool, which was the one exception to ADR 0018 until node-postgres became the only driver (2026-10-15).
- **Secrets (2026-10-05, user):** no credential in a committed file, not even a local default ([ADR 0021](../../docs/adr/0021-secrets-from-the-environment.md)). Prompted by a GitGuardian alert on #54's throwaway local PostgreSQL password.
  - CI and deploys read GitHub Actions secrets, scoped per environment.
  - Local runs use a gitignored `.env` that `pnpm env:init` fills with random values, adding any secret it lacks.
  - Since 2026-10-06, `pnpm check` fails on secret-*shaped* text that scanners misread, and the README asks each clone to install ggshield as the repository's own pre-commit hook, never globally.
- **Test gate (2026-10-06, user):** every pull request into `staging` or `main` must pass the backend suite in CI before it merges. GitHub Actions runs it as the required check **Backend tests**; since #82 (2026-10-07) that is the root workspace's `pnpm check` plus a smoke test of the whole Compose stack. A ruleset enforces the check, and repository admins may bypass it only for the post-release back-merge. See [[Verification Gates]]. Release PRs get the check through a GitHub App token (2026-10-07); see [[Release Automation]].
- **Walking skeleton, PR 1 (2026-10-07, #82):** the repo root is the pnpm and Turborepo workspace from architecture.md §2, with one package per context, and `docker-compose.yml` runs `proxy`, `web`, `api`, `events`, `solver-worker` and `postgres`, each with a health check (`web` and `proxy` since #85). Apps run from source through swc inside their images. The database bootstrap and the migration command come with PR 2.
- **Walking skeleton, PR 2 split in three (2026-10-15, user):** 2a is the database and its migration safeguards, 2b the platform's unit of work, idempotency and outbox publisher, and 2c the ledger and inventory tables with the race for the last sheet. Each context's tables arrive with the PR that first uses them, not all at once.
- **Walking skeleton, PR 2a (2026-10-15, #87):**
  - The bootstrap in `db/bootstrap/` creates the four roles; the migrator can log in and has `CREATE` on each environment's database.
  - The first migration adds the `platform` schema, `platform.current_workspace_id()` and the `workspace` table, with forced row-level security.
  - `@shearpath/db`, in `db/`, holds the spike's migration tooling (round trip, snapshot, schema check, `deploy:check`, reverse), with the spike's changes applied.
  - On a fresh machine, `pnpm db:setup dev`, then `docker compose up`. Every other environment follows [the migration runbook](../../docs/runbooks/migrations.md).
  - `api`, `events` and `solver-worker` each connect with their own role. They refuse to start while a migration in `db/required-migrations.txt` is missing, and report the database in their health checks.
- **Walking skeleton, PR 2b (2026-10-15, #89):**
  - `platform` has the unit of work: SERIALIZABLE, scoped to a workspace, retried on serialization failures.
  - Idempotency keys are stored inside the command's unit of work. A domain refusal is stored too, its effects rolled back to a savepoint (D9, D10).
  - Outbox events carry a schema version. The `events` command runs the outbox publisher in a loop, one publisher at a time.
  - The migration adds `platform.outbox_event` and `platform.idempotency_key`. Only `shearpath_events` sees every workspace's events, and it may change nothing but `publication_seq`.
  - The consumer checkpoint and Socket.IO tables move to PR 5, next to the live sender.
- **Driver switched to node-postgres (2026-10-15, user, #90, in #89):** postgres.js 3.4.9 can commit half of a transaction when its connection drops inside `sql.begin()` (upstream #1248). It also crashes the process and can leave its pool stuck. No fix had been released.
  - node-postgres 8.23 handled the same scenarios cleanly when tested first, and replaced it while only `platform` and the migration tooling used the driver ([ADR 0018](../../docs/adr/0018-raw-sql-with-postgres-js.md), amended).
  - `platform`'s `sql` tagged template keeps every value a bound parameter.
  - A transaction refuses statements once it has ended, and a broken connection is discarded.
  - The user also suggested a separate query service in Python or C#. It was rejected because it moves the same failure onto a network hop and splits the in-process unit of work.
- **Walking skeleton, PR 2c (2026-10-15, #93), which completes PR 2:**
  - The `ledger` schema has locations, stock items, transactions, ledger lines and balances. Each stock item counts in one unit (sheets, pieces or strips), so quantities of different kinds are never added together.
  - Ledger lines are append-only through grants. Balances never go below zero, and are updated, or inserted when new, in the same transaction as their lines. An upsert can't work here: PostgreSQL checks the would-be inserted row against `quantity >= 0` before it finds the existing row.
  - The `inventory` schema has lots and reservations. A lot stores a reserved total under `CHECK (reserved <= on_hand)` (ADR 0011).
  - **Reservations are pinned to one lot in release A (user, 2026-10-15).** Flexible claims, on any lot of a spec and bound at issue, come later with their own typed reference.
  - The commands are intake, reserve and cancel, each with a versioned event checked in `contracts` before it's recorded.
  - Issue and transfers come with PR 3.
  - `@shearpath/db` publishes the database test harness, and lint lets only a package's `test/` folder import it.
- **Walking skeleton, PR 3 split in four (2026-10-15, user):** 3a is the API foundation; 3b transfers and issue; 3c ordering and planning, with the precomputed layout and release → reserve; 3d production reports, lineage and the balance-table test through REST.
- **Walking skeleton, PR 3a (2026-10-15, #97):**
  - REST shapes come from zod contracts through nestjs-zod. The OpenAPI document is committed (`apps/api/openapi.json`), and a test fails while it differs from the generated one.
  - Every error leaves the API as problem details with a stable code.
  - Commands require an `Idempotency-Key`. The interceptor only records where the command went; the key is stored in the command's unit of work.
  - **The workspace comes from a cookie only, never a header.** `GET /session` pins a visitor to the newest active fictional workspace. A retired one answers `409 workspace-retired`, and `GET /session` then joins its replacement. `api` finds the demo workspace through a read-only policy limited to active fictional rows, which are public demo data.
  - `SEED_ALLOWED=true pnpm db:seed <env>` creates the demo workspace and the scenario's locations. It runs in the api image and is refused elsewhere.
  - The first endpoints are intake (demo step 1), and the lot, location and balance queries.
- **Date:** 2026-09-29
- **Rationale:** A familiar, transactional stack fits ledger and idempotency needs.
- **Affects:** [[Solver Adapter]], [[Demo Experience]]
- **Revisit when:** choosing hosting, deciding authentication for prod, or if the walking skeleton ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34)) contradicts a spike decision.
