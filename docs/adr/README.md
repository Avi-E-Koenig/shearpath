# Architecture decision records

Decisions that are hard to reverse, would surprise a new reader, and came from a real trade-off. Each record says what was decided and why, and which alternatives were rejected.

| # | Decision | Status |
|---|---|---|
| [0001](0001-shared-stock-ledger-kernel.md) | Inventory and Production share a stock ledger kernel | Accepted |
| [0002](0002-append-only-stock-ledger.md) | Stock is an append-only ledger with rebuildable balances | Accepted |
| [0003](0003-two-sided-transfers.md) | A transfer needs two confirmations, and in transit is a real location | Accepted |
| [0004](0004-reservations-are-claims.md) | Reservations are claims on stock, owned by Inventory | Accepted |
| [0005](0005-solver-behind-validated-adapter.md) | The layout solver runs behind an adapter, and its output is validated independently | Accepted |
| [0006](0006-transactional-outbox.md) | Events are written in the same transaction and processed after commit | Accepted |
| [0007](0007-demo-role-switching.md) | The demo uses role switching instead of authentication | Accepted (amended) |
| [0008](0008-docker-everywhere-host-deferred.md) | The whole stack runs in Docker, and the hosting choice is deferred | Accepted |
| [0009](0009-precomputed-demo-layout-with-live-resolve.md) | Release A shows a precomputed, validated layout, with an optional live re-solve | Accepted |
| [0010](0010-solver-workers-with-postgres-queue.md) | Solves run in solver worker containers fed by a PostgreSQL job queue | Accepted |
| [0011](0011-serializable-stock-commands.md) | Commands that change stock run at SERIALIZABLE isolation, with automatic retry | Accepted (amended) |
| [0012](0012-rest-json-api-with-openapi.md) | The API is versioned REST/JSON, with schemas defined once in TypeScript and published as OpenAPI | Accepted (amended) |
| [0013](0013-websocket-live-updates.md) | Live updates reach the browser over Socket.IO on WebSockets, fed by the outbox | Accepted (amended) |
| [0014](0014-staging-and-prod-environments.md) | Two environments: staging serves the demo, prod holds real data | Accepted |
| [0015](0015-workspace-scoped-data.md) | All data is scoped by workspace from day one | Accepted (amended) |
| [0016](0016-pnpm-turborepo-monorepo.md) | The code is one TypeScript monorepo, managed with pnpm workspaces and Turborepo | Accepted |
| [0017](0017-nestjs-backend-framework.md) | The backend runs on NestJS, with the domain kept framework-free | Accepted (amended) |
| [0018](0018-raw-sql-with-postgres-js.md) | Data access is raw SQL through node-postgres, with zod-checked rows | Accepted (amended) |
| [0019](0019-manual-reversible-migrations-with-dbmate.md) | Migrations are reversible SQL files applied by a person, one environment at a time | Accepted (amended) |
| [0020](0020-database-roles-and-forced-rls.md) | Separate database roles, with row-level security forced on every workspace table | Accepted (amended) |
| [0021](0021-secrets-from-the-environment.md) | Secrets come only from the environment: GitHub secrets for CI and deploys, a generated `.env` locally | Accepted |
| [0022](0022-self-hosted-accounts-and-sessions.md) | Prod uses self-hosted accounts and server-side sessions; staging keeps the open demo | Accepted |
| [0023](0023-nextjs-mui-static-frontend.md) | The web app is a Next.js + MUI static export, built beside the Vue app and then cut over | Accepted (implemented) |

Smaller and product-level decisions, including open ones, live in the [knowledge vault's decisions index](<../../vault/Decisions Index.md>).
