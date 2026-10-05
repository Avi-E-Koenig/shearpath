---
status: accepted
---
# Separate database roles, with row-level security forced on every table

The schema is owned by `shearpath_migrator`, used only by the person running migrations. The services connect as `shearpath_app`, and checks and ad-hoc queries use `shearpath_readonly`. Every business table has `FORCE ROW LEVEL SECURITY`. We did this because PostgreSQL skips row-level security for a table's owner: if the services connected as the role that created the tables, the workspace backstop from [ADR 0015](0015-workspace-scoped-data.md) would silently do nothing.

## Roles

- **`shearpath_migrator`** owns every schema. Its credentials are used only by whoever runs dbmate ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)), and never appear in an app's environment file in staging or prod.
- **`shearpath_app`** is used by `api`, `events` and `solver-worker`. It has only the grants the code needs: no `UPDATE` or `DELETE` on `ledger.stock_line` ([ADR 0002](0002-append-only-stock-ledger.md)), and no `BYPASSRLS`.
- **`shearpath_readonly`** serves the prod smoke checks, the deploy check and ad-hoc queries.

## Consequences

- Integration tests check these rules directly: another workspace's rows are invisible, ledger lines can't be updated or deleted, and `shearpath_app` can't bypass row-level security.
- Each new table's migration must enable and force row-level security and grant the app role explicitly. The schema snapshot diff makes a missing grant or policy visible in review.
