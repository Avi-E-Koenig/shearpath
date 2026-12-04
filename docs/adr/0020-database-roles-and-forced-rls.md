---
status: accepted
---
# Separate database roles, with row-level security forced on every workspace table

The schema is owned by `shearpath_migrator`, used only by the person running migrations. The services connect as `shearpath_app`; the `events` worker's cross-workspace work (numbering and live delivery) uses `shearpath_events`; `solver-worker` uses `shearpath_solver`; checks and ad-hoc queries use `shearpath_readonly`. Every business table, that is every table that holds workspace data, has `FORCE ROW LEVEL SECURITY`. We did this because PostgreSQL skips row-level security for a table's owner: if the services connected as the role that created the tables, the workspace backstop from [ADR 0015](0015-workspace-scoped-data.md) would silently do nothing.

*Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`): the fourth role, the bootstrap, and forced row-level security scoped to workspace data.*

*Amended 2026-11-17, for the live solve ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34), PR 4): `solver-worker` moves from `shearpath_app` to a fifth role, `shearpath_solver`, so it can claim the oldest solve job across workspaces ([ADR 0010](0010-solver-workers-with-postgres-queue.md)).*

*Amended 2026-11-19, for the demo reset ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34), PR 5d): `shearpath_app` may set `retired_at` on its own workspace, and `shearpath_solver` may see which workspaces are retired, so it skips their queued solves ([ADR 0015](0015-workspace-scoped-data.md)).*

*Amended 2026-12-03, for server-side sessions ([#177](https://github.com/Avi-E-Koenig/shearpath/issues/177)): until accounts bring `shearpath_auth` ([#179](https://github.com/Avi-E-Koenig/shearpath/issues/179)), `shearpath_app` reads, opens and moves sessions in `auth.session`, under a policy that shows it only the session whose token hash the transaction presents.*

*Amended 2026-12-03, for accounts ([#179](https://github.com/Avi-E-Koenig/shearpath/issues/179)): a sixth role, `shearpath_auth`, owns access to the `auth` schema; sessions move to it from `shearpath_app`, which keeps no access there.*

## Roles

- **`shearpath_migrator`** owns every schema. Its credentials are used only by whoever runs dbmate ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)), and never appear in an app's environment file in staging or prod.
- **`shearpath_app`** is used by `api`, and by the `events` consumers that write workspace data (projections, tasks), each in the event's workspace. It has only the grants the code needs: no `UPDATE` or `DELETE` on `ledger.stock_line` ([ADR 0002](0002-append-only-stock-ledger.md)), and no `BYPASSRLS`. It may `SELECT` its own workspace's outbox events, for the live gateway's replay ([ADR 0013](0013-websocket-live-updates.md)); forced row-level security keeps other workspaces' events invisible. It may set `retired_at` on its own workspace, for the demo reset ([ADR 0015](0015-workspace-scoped-data.md)).
- **`shearpath_events`** is used by the `events` outbox publisher and live-delivery consumer, which work across workspaces, something `shearpath_app` can't do under forced row-level security, by design. It gets a cross-workspace policy on `platform.outbox_event` alone, `UPDATE` on `publication_seq` only, and its own consumer checkpoints; no other table.
- **`shearpath_solver`** is used by `solver-worker`. Claiming the oldest queued job means seeing every workspace's queue, so it gets a cross-workspace policy on `planning.solve_job` alone, and `UPDATE` there only on the queue columns (state, lease, attempt token, outcome). It saves a result as anyone else would: in the job's workspace, under the tables' ordinary workspace policies, with `INSERT` on `planning.layout_candidate` (and `SELECT`, to read back the id) and `platform.outbox_event`, and `SELECT` on `planning.cutting_job`'s status alone, to discard a result for a job released meanwhile. It can read no other business table, and of `platform.workspace` only whether each workspace is retired, so it skips queued solves of a retired one.
- **`shearpath_auth`** is used by `api` for sign-in, the session lookup and account management only ([ADR 0022](0022-self-hosted-accounts-and-sessions.md)). Those happen before any workspace is known, so it works across workspaces, in the `auth` schema alone: it reads and writes accounts, memberships and sessions, and records and prunes sign-in attempts. The workspace tables there (memberships, sessions) force row-level security with one policy for it. It has no grant on any business table, and `shearpath_app` none on the `auth` schema.
- **`shearpath_readonly`** serves the prod smoke checks, the deploy check and ad-hoc queries. It needs `SELECT` on every table, because the deploy check's `pg_dump` locks each table it dumps.

## Bootstrap

Roles are cluster-wide, so they are not created by a migration: a migration's reverse runs in one database and can't drop a role that another database still uses. A bootstrap script, run once per cluster by the person who owns it, creates the six roles; their passwords are set per environment. For each database, the bootstrap also grants `shearpath_migrator` `CREATE` on it, so every migration runs as the migrator, schemas included, with no superuser in the migration path.

**Forced row-level security covers business tables.** Tables with no workspace column, such as consumer checkpoints (one row per consumer) and the Socket.IO adapter's transport scratch table, have none; each one is listed with its reason in its migration.

## Consequences

- Integration tests check these rules directly: another workspace's rows are invisible, ledger lines can't be updated or deleted, `shearpath_app` can't bypass row-level security, `shearpath_events` can read no business table but the outbox and update nothing there but `publication_seq`, and `shearpath_solver` sees other workspaces only in the solve queue, and of the workspaces themselves only whether each is retired.
- Each new workspace table's migration must enable and force row-level security, using `platform.current_workspace_id()` ([ADR 0015](0015-workspace-scoped-data.md)), and grant each role explicitly. The schema snapshot includes owners and grants ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)), so its diff makes a missing grant or policy visible in review.
