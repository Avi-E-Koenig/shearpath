# Demo reset

Replaces the demo's workspace with a freshly seeded one ([ADR 0015](../adr/0015-workspace-scoped-data.md)). Staging and dev only; prod holds real data and the command refuses it ([ADR 0014](../adr/0014-staging-and-prod-environments.md)).

## When

- The shared demo has drifted from the two-order story (visitors left half-finished jobs, odd stock).
- Before a demo or a `verify:staging` run that needs a clean plant.

## Run it

On the host of the environment, after the stack is built and migrated:

```bash
SEED_ALLOWED=true pnpm db:reset staging
```

It prints the new workspace and the ones it retired. In order, it:

1. Seeds a new demo workspace with the plant (locations, stations and the demo cutting profile). New sessions join it from then on.
2. Retires every earlier demo workspace, each in its own transaction, with a `WorkspaceRetired` event on the `workspace` topic.

## What visitors see

- Open tabs get `WorkspaceRetired` live, rejoin the new workspace and reload. A tab that missed it rejoins on its next REST call (409 `workspace-retired`) or socket reconnect (`connect_error` `workspace-retired`).
- Nothing is deleted. The retired workspace stays readable to `shearpath_readonly` for ad-hoc checks until a purge removes it.

## Solves in flight

- A solve already running finishes into the retired workspace, which nothing reads. If its worker dies, the job stays `running`: no worker claims a retired workspace's jobs.
- Queued solves of a retired workspace are never claimed.

## Check

```sql
-- as shearpath_readonly
SELECT id, created_at, retired_at FROM platform.workspace WHERE fictional ORDER BY created_at DESC LIMIT 3;
```

Exactly one fictional workspace has `retired_at` null: the new one.
