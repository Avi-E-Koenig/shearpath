# Migration runbook

How a person applies schema migrations to one environment ([ADR 0019](../adr/0019-manual-reversible-migrations-with-dbmate.md)). Run it per environment: dev first, then staging, then prod. Each release's pending migrations go in together as one **batch**. Nothing applies migrations automatically, and the services refuse to start while a migration they require is missing.

Every command runs from the repository root, on the machine that runs the environment's Compose stack. Each environment is one database on its cluster, `shearpath_<env>` ([ADR 0014](../adr/0014-staging-and-prod-environments.md)). The commands read their passwords from the environment: `.env` locally (`pnpm env:init`), the environment's secrets elsewhere ([ADR 0021](../adr/0021-secrets-from-the-environment.md)).

## A fresh machine

```shell
pnpm db:setup dev     # local passwords, the cluster bootstrap, then every migration
docker compose up
```

`db:setup` is for a database with no data to lose. Every environment that holds data follows the flow below.

## Once per cluster, and once per environment

Staging's and prod's passwords come from `scripts/github-env-init.sh <env>` ([ADR 0021](../adr/0021-secrets-from-the-environment.md)). It keeps them in `~/.config/shearpath/<env>.env` (mode 600, outside the repo), adding a value for any it lacks. It also sets the five service roles' passwords as secrets of the GitHub environment `<env>`, with `SHEARPATH_ENV`, `SEED_ALLOWED`, `DEMO_MODE` (true for staging, false for prod) and `SOLVER_CONCURRENCY` as its variables. The superuser's and the migrator's passwords stay in the file only. Run the bootstrap and the migrations with that file's values in the environment.

The roles, and the grants that let `shearpath_migrator` create schemas, come from [db/bootstrap/](../../db/bootstrap/), not from a migration ([ADR 0020](../adr/0020-database-roles-and-forced-rls.md)):

```shell
pnpm db:bootstrap $ENV
```

It creates the six roles and sets their passwords, creates `shearpath_$ENV` if it is missing, and grants the migrator `CREATE` on it. It is safe to run again. Roles belong to the cluster, so all databases on one cluster share their passwords.

A new role arrives with a migration that grants it something: run the bootstrap again before that batch, with the new password set. `shearpath_solver` came with `20261117160000_solve_queue`; it needs `SOLVER_DB_PASSWORD`, and `solver-worker` won't start without it. `shearpath_auth` came with `20261203180000_auth_accounts`; it needs `AUTH_DB_PASSWORD`, and `api` won't start without it.

## The flow

Set the environment and a timestamp once:

```shell
ENV=dev
TS=$(date -u +%Y%m%dT%H%M%SZ)
LAST=$(ls db/migrations | tail -1 | cut -d_ -f1)   # the batch's last migration
mkdir -p backups
```

1. **Back up.** Use custom format, name the file after the environment, the time and the batch's last migration, and store it outside the database volume:

   ```shell
   docker compose exec -T postgres pg_dump -Fc -U postgres -d shearpath_$ENV > backups/$ENV-$TS-before-$LAST.dump
   ```

2. **Record the applied set, then apply the batch.** dbmate runs as `shearpath_migrator`:

   ```shell
   pnpm -s dbmate $ENV status | tee backups/$ENV-$TS-status-before.txt
   pnpm -s dbmate $ENV up
   pnpm -s dbmate $ENV status | tee backups/$ENV-$TS-status-after.txt
   ```

   Trust the exit code, not the log: dbmate prints `Applied:` for a migration *before* it reports that the migration's transaction failed.

3. **Test the whole batch.** The schema, owners and grants must match the committed snapshot. Then the environment's verify command must pass (`pnpm verify:<env>`, which arrives with the balance-table scenario):

   ```shell
   pnpm db:schema-check $ENV
   ```

4. **If step 2 or 3 fails, reverse only what this batch added.** Compare `status-after` with `status-before`. Run `pnpm dbmate $ENV rollback` once for each migration the batch added, newest first, and stop at the first reverse that fails. `rollback` reverses the **highest applied version**, which is not always the last one applied. If the batch added a migration older than one already there, reverse that one with:

   ```shell
   pnpm db:reverse $ENV <version>
   ```

   It runs the migration's `-- migrate:down` SQL as the migrator **and** deletes its row from `schema_migrations`, in one transaction. Running the `down` SQL alone would leave the version recorded as applied: a later `dbmate up` would skip it, and `deploy:check` would count it. Afterwards, `pnpm dbmate $ENV status` must match `status-before` exactly. If reversing fails, write a forward fix. If that fails too, restore the *before* backup over the environment:

   ```shell
   docker compose exec -T postgres psql -U postgres -c "DROP DATABASE shearpath_$ENV WITH (FORCE)" -c "CREATE DATABASE shearpath_$ENV"
   docker compose exec -T postgres pg_restore --exit-on-error -U postgres -d shearpath_$ENV < backups/$ENV-$TS-before-$LAST.dump
   pnpm db:schema-check $ENV
   ```

   A reverse that loses data says so in its header (`-- Loses data: ...`). For those, prefer the restore.

5. **Gate the deploy.** Every migration the build requires must be applied, and the schema must match the build's snapshot exactly. This check runs as `shearpath_readonly`:

   ```shell
   pnpm deploy:check $ENV
   ```

   It reads the build's recorded set from `db/required-migrations.txt` and the snapshot from `db/schema.sql`. Deploy the new code only after it passes.

6. **Rehearse a restore.** Take a fresh backup, restore it into a scratch database, and check it against the snapshot:

   ```shell
   docker compose exec -T postgres pg_dump -Fc -U postgres -d shearpath_$ENV > backups/$ENV-$TS-after-$LAST.dump
   docker compose exec -T postgres psql -U postgres -c "CREATE DATABASE shearpath_restore"
   docker compose exec -T postgres pg_restore --exit-on-error -U postgres -d shearpath_restore < backups/$ENV-$TS-after-$LAST.dump
   pnpm db:schema-check restore
   docker compose exec -T postgres psql -U postgres -c "DROP DATABASE shearpath_restore"
   ```

## Writing a migration

- Create `db/migrations/<UTC timestamp>_<name>.sql` with a `-- migrate:up` and a `-- migrate:down` section. The reverse must restore the schema exactly, because CI's round trip checks it. If the reverse can't keep data, say so in a `-- Loses data:` line under `-- migrate:down`.
- Every table that holds workspace data gets `workspace_id` with `ENABLE` and `FORCE ROW LEVEL SECURITY`, a policy on `platform.current_workspace_id()`, and an explicit grant for each role that needs it. Tables without workspace data say why in a comment ([ADR 0020](../adr/0020-database-roles-and-forced-rls.md)).
- A backfill across workspaces can't see any rows: the migrator is `NOBYPASSRLS` and `FORCE` applies to the owner. Lift it for the statement only, in the migration's own transaction (`NO FORCE ROW LEVEL SECURITY`, the `UPDATE`, then `FORCE` again), and test that `FORCE` is back on; see `20261118160000_live_delivery_checkpoint.sql`.
- In prod, a migration may only add what the running code tolerates. Removing or renaming happens in a later release.
- Run `pnpm db:snapshot`, then commit `db/schema.sql` and `db/required-migrations.txt` with the migration. The snapshot's diff is where a reviewer sees a missing grant or policy.
- `pnpm test:integration` runs the round trip, the snapshot check, `deploy:check`, the partial-batch reverse and the database rules against a local cluster. CI runs the same tests.
