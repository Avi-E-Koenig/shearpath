# Migration runbook (draft)

Draft of `docs/runbooks/migrations.md` from [ADR 0019](../../docs/adr/0019-manual-reversible-migrations-with-dbmate.md), written for the spike's Docker cluster. A person runs it per environment, dev first, then staging, then prod, and applies each release's pending migrations as one **batch**. It was run once end to end on 5 October 2026; the log is [db/rehearsals/2026-10-05-dev.md](db/rehearsals/2026-10-05-dev.md).

Run from `spikes/nest-discovery`. Set the environment and a timestamp once:

```shell
ENV=dev
TS=$(date -u +%Y%m%dT%H%M%SZ)
LAST=$(ls db/migrations | tail -1 | cut -d_ -f1)   # the batch's last migration
mkdir -p backups
```

## Once per cluster

```shell
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres < db/roles.sql
```

Roles are cluster-wide, so they are not in a migration. Set their passwords per environment.

## The flow

1. **Back up.** Custom format, named after the environment, the time and the batch's last migration, stored outside the database volume:

   ```shell
   docker compose exec -T postgres pg_dump -Fc -U postgres -d shearpath_$ENV > backups/$ENV-$TS-before-$LAST.dump
   ```

2. **Record the applied set, then apply the batch:**

   ```shell
   scripts/dbmate.sh $ENV status | tee backups/$ENV-$TS-status-before.txt
   scripts/dbmate.sh $ENV up
   scripts/dbmate.sh $ENV status | tee backups/$ENV-$TS-status-after.txt
   ```

   Trust the exit code, not the log: dbmate prints `Applied:` or `Rolled back:` for a migration *before* it reports that the transaction failed.

3. **Test the whole batch.** The schema, owners and grants must match the committed snapshot, then the environment's verify command must pass:

   ```shell
   pnpm db:schema-check $ENV
   pnpm verify $ENV
   ```

4. **If step 2 or 3 fails, reverse only what this batch added.** Compare `status-after` with `status-before`. Run `scripts/dbmate.sh $ENV rollback` once per migration the batch added, newest first, and stop at the first reverse that fails. `rollback` reverses the **highest applied version**, not the last one applied, so if the batch added a migration older than one already there, reverse that one with

   ```shell
   pnpm db:reverse $ENV <version>
   ```

   which runs its `-- migrate:down` SQL **and** deletes its row from `schema_migrations` in one transaction. Running the `down` SQL alone would leave the version recorded as applied, so a later `dbmate up` would skip it and `deploy:check` would count it. Then compare `dbmate status` with `status-before`: the applied set must match it exactly. If reversing fails, write a forward fix. If that fails, restore the *before* backup over the environment:

   ```shell
   docker compose exec -T postgres psql -U postgres -c "DROP DATABASE shearpath_$ENV WITH (FORCE)" -c "CREATE DATABASE shearpath_$ENV"
   docker compose exec -T postgres pg_restore --exit-on-error -U postgres -d shearpath_$ENV < backups/$ENV-$TS-before-$LAST.dump
   pnpm verify $ENV
   ```

   A reverse that loses data says so in its header (`-- Loses data: ...`); for those, prefer the restore.

5. **Gate the deploy.** Every migration the build requires must be applied, and the schema must match the build's snapshot exactly. This runs as `shearpath_readonly`:

   ```shell
   pnpm deploy:check $ENV
   ```

   It reads the build's recorded set from `db/required-migrations.txt` and the snapshot from `db/schema.sql`, and connects with `READONLY_DB_PASSWORD`. Deploy the new code only after this passes.

6. **Rehearse a restore.** Take a fresh backup, restore it into a scratch database, and check it against the snapshot:

   ```shell
   docker compose exec -T postgres pg_dump -Fc -U postgres -d shearpath_$ENV > backups/$ENV-$TS-after-$LAST.dump
   docker compose exec -T postgres psql -U postgres -c "CREATE DATABASE shearpath_restore"
   docker compose exec -T postgres pg_restore --exit-on-error -U postgres -d shearpath_restore < backups/$ENV-$TS-after-$LAST.dump
   pnpm db:schema-check restore
   docker compose exec -T postgres psql -U postgres -c "DROP DATABASE shearpath_restore"
   ```
