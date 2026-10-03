---
status: accepted
---
# All data is scoped by workspace from day one

Every table that holds business data carries a `workspace_id`, and every command and query is scoped to exactly one workspace. Release A uses a single shared demo workspace on staging ([ADR 0014](0014-staging-and-prod-environments.md)), with a reset command that reseeds the two-order scenario. Per-visitor sandboxes, each a freshly seeded workspace, are added later as a feature. In prod, the same id becomes the customer (tenant) id. We chose this over a shared dataset with no scoping because adding scoping later would touch every table and query in the ledger, while adding it now costs one column and one rule.

## Rules

- **Every business table** has `workspace_id` as part of its key or with an index. Foreign keys stay within one workspace.
- **Scoping is enforced in the data layer, not by convention.** Each request resolves its workspace once, and repository and query code can't run without it. PostgreSQL row-level security on `workspace_id` is the backstop.
- **Ledger, outbox events, solve jobs and WebSocket topics** all carry the workspace. A subscriber only receives its workspace's events ([ADR 0013](0013-websocket-live-updates.md)).
- **Reset** deletes and reseeds one workspace, in one transaction, and only where seeding is allowed (staging).
- **Demo roles** ([ADR 0007](0007-demo-role-switching.md)) act inside the current workspace.

## Considered options

- **Per-visitor sandboxes now.** Most robust for a public demo, but extra work before release A needs it.
- **Shared demo with periodic reset, no workspace column.** Simplest today, but scoping added later means migrating every table and query, and it is also how one customer's data leaks into another's.
- **Schema or database per workspace.** Strong isolation, but heavy for many small demo sandboxes, and it complicates migrations.

## Consequences

- Tests run each scenario in its own workspace, so tests can run in parallel without colliding.
- Sandboxes later only need workspace creation, seeding and idle cleanup: no schema change.
- Every query plan includes `workspace_id`, which indexes must lead with or include.
