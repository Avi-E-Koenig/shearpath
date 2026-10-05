---
status: accepted
---
# Migrations are reversible SQL files applied by a person, one environment at a time

Schema changes are plain `.sql` files, each with an `up` and a reverse `down` section, applied with dbmate. Nothing applies them automatically: there is no migrate step on startup or deploy. A person applies migrations to dev first, then staging, then prod, and tests each environment before moving on. Migrations are applied and verified **per batch**: all of a release's migrations pending in an environment go in together. We chose this because a schema change to a stock ledger is the riskiest change the system has. We want a human watching each step, a tested way back, and proof on a lower environment before a higher one.

## The flow, per environment (dev → staging → prod)

1. **Back up.** `pg_dump` in custom format, named after the environment, the time and the batch's last migration, stored outside the database volume.
2. **Apply** the batch with `dbmate up`, after recording the applied set with `dbmate status`.
3. **Test** after the whole batch. Compare the schema with the committed `schema.sql`, then run the environment's verify command.
4. **If it fails,** first reverse the batch: compare the applied set after the failure with the one recorded before, and `dbmate rollback` only the migrations this batch actually added, newest first. dbmate runs each migration in its own transaction, so when A succeeds and B fails, only A is reversed. Rolling back once per *planned* migration would undo one from before the batch. Stop at the first reverse that fails. If reversing fails, write a forward fix. If that fails, restore the backup.
5. **Deploy** the new code only after the batch has passed on that environment.

`docs/runbooks/migrations.md` holds the exact commands.

## Safeguards

- **Partial-batch test.** CI applies a batch in which a later migration fails, and checks that the reverse procedure undoes only the migrations that succeeded.
- **Round trip in CI.** Every migration is applied, reversed, checked against the schema from before it, and applied again. A reverse that doesn't restore the schema fails the build. A reverse that can't keep data says so in its header, and the runbook then points to the backup.
- **Schema snapshot.** dbmate's `schema.sql` is committed, so every schema change appears as a diff in its PR, and each environment's schema check compares against it.
- **Deploy gate.** Each build records the **full set** of migrations it needs, not just the highest version: dbmate versions are timestamps, so a migration merged from another branch can be older than one already applied. `pnpm deploy:check <env>` checks the exact target state: it refuses if any required migration is missing, or if the schema doesn't match the build's snapshot.
- **Startup check.** `api`, `events` and `solver-worker` refuse to start if any migration in their required set is missing. Newer migrations are allowed, because a compatible migration may already be applied while old code still runs, for example an old replica restarting during the post-migration tests.
- **Compatible with the running code.** In prod, a migration may only add what the running code tolerates, because the old code keeps running through the post-migration tests. Removing or renaming happens in a later release. Until the first prod release, staging may migrate in a maintenance window instead.
- **Owner credentials stay with the person** running migrations ([ADR 0020](0020-database-roles-and-forced-rls.md)).
- **Restores are rehearsed.** A fresh backup is restored into a scratch database and checked against the schema snapshot.

Test databases, locally and in CI, are fixtures, not environments: the test setup migrates them automatically from the same files.

## Considered options

- **Automatic migrations on deploy** (a one-shot `migrate` service). Simpler, but a bad migration reaches every environment the moment it deploys, with nobody watching.
- **Forward-only migrations.** Common and simpler to write, but the only way back from a bad change is a fix under pressure or a restore.
- **psql by hand.** Nothing records what each environment has.
- **Our own runner.** Fully under our control, but dbmate is established and already does status, dump and rollback.
