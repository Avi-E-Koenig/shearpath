---
status: accepted
---
# All data is scoped by workspace from day one

Every table that holds business data carries a `workspace_id`, and every command and query is scoped to exactly one workspace. Release A uses a single shared demo workspace on staging ([ADR 0014](0014-staging-and-prod-environments.md)), with a reset command that reseeds the two-order scenario. Per-visitor sandboxes, each a freshly seeded workspace, are added later as a feature. In prod, the same id becomes the customer (tenant) id. We chose this over a shared dataset with no scoping because adding scoping later would touch every table and query in the ledger, while adding it now costs one column and one rule.

## Rules

- **Every business table** has `workspace_id` as part of its key or with an index. Foreign keys stay within one workspace.
- **Scoping is enforced in the data layer, not by convention.** Each request resolves its workspace once, and repository and query code can't run without it. PostgreSQL row-level security on `workspace_id` is the backstop.
- **The workspace comes from the session** (its cookie), for HTTP requests and socket connections alike, never from a header or the socket handshake. Each transaction sets it transaction-locally (`set_config('app.workspace_id', $1, true)`, the parameterized form of `SET LOCAL`). Every policy and every `workspace_id` default reads it through one SQL function, `platform.current_workspace_id()`. Once a pooled connection has used the setting, `current_setting` returns `''` instead of NULL, so the function maps `''` to NULL before casting. *Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`).*
- **Ledger, outbox events, solve jobs and WebSocket topics** all carry the workspace. A subscriber only receives its workspace's events ([ADR 0013](0013-websocket-live-updates.md)).
- **Reset replaces, never deletes.** Resetting the demo creates a freshly seeded workspace, marked `fictional`, and points the demo at it, only where seeding is allowed (staging). The old workspace's sessions are invalidated, and connected browsers are told the workspace was replaced and reload. Its solves and event consumers are left to finish, cancelled, or fenced: they still act only on the old workspace, which nothing reads any more. Then it is marked retired (`retired_at`).
- **Purging** a retired workspace is a staging maintenance job, the only exception to the ledger's no-deletion rule ([ADR 0002](0002-append-only-stock-ledger.md)). It removes a whole workspace, never single rows, and requires staging, `fictional` and `retired_at`. It is unavailable in prod.
- **Demo roles** ([ADR 0007](0007-demo-role-switching.md)) act inside the current workspace.

## Considered options

- **Per-visitor sandboxes now.** Most robust for a public demo, but extra work before release A needs it.
- **Shared demo with periodic reset, no workspace column.** Simplest today, but scoping added later means migrating every table and query, and it is also how one customer's data leaks into another's.
- **Schema or database per workspace.** Strong isolation, but heavy for many small demo sandboxes, and it complicates migrations.

## Consequences

- Tests run each scenario in its own workspace, so tests can run in parallel without colliding.
- Sandboxes later only need workspace creation, seeding and idle cleanup: no schema change. Idle cleanup retires a sandbox and then purges it under the same rules as a replaced demo.
- Every query plan includes `workspace_id`, which indexes must lead with or include.
