# NestJS discovery spike

Spike for [issue #38](https://github.com/Avi-E-Koenig/shearpath/issues/38): a small, throwaway proof that every technology the walking skeleton ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34)) relies on works together end to end. It is its own pnpm workspace, outside any build graph. Each ticket adds a slice, and records a **keep** or **change** verdict for each item it covers.

## Run it

Needs Node 24, Corepack (for the pinned pnpm) and Docker.

```shell
cd spikes/nest-discovery
pnpm check    # install, start PostgreSQL 18, recreate and migrate the test database, then typecheck, lint and test
```

`pnpm check` is `pnpm install`, then `pnpm env:init`, then `pnpm db:test` ([scripts/db-test.sh](scripts/db-test.sh)), then `turbo run typecheck lint test --concurrency=2`. PostgreSQL listens on `localhost:5418` only and keeps its data in tmpfs. `docker compose down` stops it.

No password is committed, not even a local default (ADR 0021). `pnpm env:init` writes a gitignored `.env` with random values the first time; [.env.example](.env.example) lists the names. CI sets the same names from GitHub secrets, and variables already set win over `.env`.

## Layout

```text
apps/api/             NestJS 12 on Express; one thin module per package
packages/platform/    connection and workspace-scoped transactions (no NestJS)
packages/inventory/   the sheet slice: SQL and zod row schemas (no NestJS)
checks/               lint-boundary and Turborepo checks
db/migrations/        dbmate migrations, each with a reverse
```

## Verdicts

### Tracer bullet ([#46](https://github.com/Avi-E-Koenig/shearpath/issues/46))

`GET /api/v1/inventory/sheets` returns the current workspace's sheets, read as `shearpath_app` through row-level security, and [apps/api/test/sheets.test.ts](apps/api/test/sheets.test.ts) proves it against PostgreSQL 18.

| Item | Verdict | What surprised us |
|---|---|---|
| pnpm workspaces, Node 24, `packageManager` pin (ADR 0016) | **keep** | pnpm 12 blocks dependency build scripts until allowed (`allowBuilds` in `pnpm-workspace.yaml`, here for `@swc/core`), and it holds back very recently published packages unless excluded; it wrote those exclusions into `pnpm-workspace.yaml` by itself. Both are supply-chain defaults worth keeping. |
| Turborepo with capped concurrency (ADR 0016) | **keep** | Turborepo 2.11 writes an `AGENTS.md` into the repo whenever it detects an AI agent running it; `"agentGuidance": false` in `turbo.json` turns that off. `--concurrency=2` on the CLI; [checks/boundaries.test.ts](checks/boundaries.test.ts) fails if a root script runs `turbo run` without it. |
| Framework-free packages, one thin NestJS module each (ADR 0017) | **keep** | Nothing. The packages export TypeScript source, so no build step sits between them and the app. |
| Lint rule blocking `@nestjs/*` in `packages/` (ADR 0017) | **keep** | ESLint's built-in `no-restricted-imports`, scoped to every TypeScript and JavaScript file under `packages/`, is enough; no plugin needed. The check lints a snippet as if it lived in a package. |
| NestJS version | **change** (pin 12) | NestJS 12 (current, released August 2026) ships as ESM only. Relative imports need explicit `.ts` extensions (`allowImportingTsExtensions`). It worked here unchanged, but nestjs-zod 5.5 declares peers only up to NestJS 11; #48 tests whether it works anyway. ADR 0017 names no version, so it should say 12 and ESM. |
| PostgreSQL 18, and dbmate, in Docker Compose (ADRs 0008, 0019) | **keep** | Nothing. dbmate's official image (2.36.0) ships `pg_dump` 18.6, which `dbmate dump` needs to match the server, so nothing needs installing on the host but Docker. |
| dbmate migration creating the three roles and the table with forced RLS (ADRs 0019, 0020) | **keep**, with open questions | Roles are cluster-wide, not per database, so the migration creates them only when missing, yet its reverse drops them unconditionally; #49's round trip tests what that does. Creating roles needs a superuser, so this migration runs as `postgres` and switches to `shearpath_migrator` (`SET LOCAL ROLE`) to own what it creates; `shearpath_migrator` is `NOLOGIN` here. Passwords are per environment, so they stay out of migrations: the test setup sets them. |
| Committed `schema.sql` (ADRs 0019, 0020) | **change** | dbmate dumps with `--no-owner --no-privileges`, so [db/schema.sql](db/schema.sql) shows tables and policies but no grants and no owners. ADR 0020 counts on the snapshot diff to make "a missing grant or policy visible in review"; for grants it doesn't. #49 decides how the schema check covers them. PostgreSQL 18's `pg_dump` also adds `\restrict` lines, which dbmate pins to a fixed key so the file stays stable. |
| `SET LOCAL` workspace for row-level security (ADRs 0015, 0020) | **change** (the policy form) | `SET LOCAL` takes no bind parameter, so the code uses `set_config('app.workspace_id', $1, true)`, which has the same transaction-local effect. Once a pooled connection has used it, `current_setting('app.workspace_id', true)` returns `''` instead of NULL, and a plain `::uuid` cast in the policy throws on the next query without a workspace. Every policy needs `nullif(current_setting(...), '')::uuid`; the test forces both cases on one connection. The read helper also runs `READ ONLY`, and queries take a `WorkspaceTx` that only the helper creates, so no query runs unscoped. |
| postgres.js tagged templates, rows parsed with zod (ADR 0018) | **keep** | Nothing. |
| Connected as `shearpath_app` (ADR 0020) | **keep** | The test asserts `current_user`, `rolbypassrls` and `rolsuper`, and that the app sees no rows with no workspace set. The app role gets only `SELECT` until a ticket writes. |
| Workspace resolved once per request (ADR 0015) | **keep**, as a guard later | A param decorator reading an `x-workspace-id` header was enough here. The architecture's guard and cookie come with the skeleton. |
| Vitest with `unplugin-swc` (ADR 0017) | **change** (drop the plugin, probably) | Vitest 5 runs on Vite 8, whose Oxc transform emits decorator metadata itself: [apps/api/test/decorator-metadata.test.ts](apps/api/test/decorator-metadata.test.ts), which injects by constructor type alone, passes with and without the plugin (`pnpm --filter @spike/api test:no-swc`). Jest was not needed. The plugin stays in for now; the skeleton can drop it once the remaining tickets pass without it. |
