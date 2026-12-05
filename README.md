# Shearpath

**Trace every cut, from raw sheet to finished part.**

Shearpath is a portfolio demo of production operations software for a fictional sheet-metal plant. It follows customer orders through a shared cutting job, tracks the physical stock as it moves between stations, and records what was actually produced, so that everyone on the floor works from one current picture and any finished part can be traced back to the sheet it came from.

> **Status:** building release A's walking skeleton ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34)). The documents below are living drafts and will change as the build progresses.
>
> **Fictional data only.** Shearpath is a demonstration, not a production MES (manufacturing execution system). Its role switching is not authentication.

## Read first

| Document | What it covers |
|---|---|
| [Product brief](docs/product-brief.md) | The problem, the people, the demo, alternatives, scope and risks |
| [Design overview](docs/design.md) | Architecture, the core model, how correctness is guaranteed, and the demo's deliberate simplifications |
| [Architecture decisions](docs/adr/README.md) | Seven key design decisions, why they were made and what was rejected |
| [Context map](GLOSSARY-MAP.md) | The contexts, their glossaries and how work passes between them |
| [Knowledge vault](vault/_index.md) | The full model as linked notes: every concept, decision and where it came from |

## For hiring managers

This repo shows how I approach a real operational domain: modeling, correctness under concurrency, and honest data. The [design overview](docs/design.md) and the [architecture decisions](docs/adr/README.md) are the quickest way in.

## The demo in one paragraph

Two orders, **O-101** (8 panels, cut then folded) and **O-102** (6 blanks, cut only), share one cutting job on 2 aluminum sheets. The warehouse sends the sheets and the station confirms they arrived; the operator reports the cut; the panels are folded; the manager traces both orders back to the same sheets. Every step has known numbers, so the story is also the first acceptance test. In release B, the customer cuts O-101 to 6 panels mid-production, and the change reaches the folding station before it's too late.

## Engineering ideas

- **Append-only stock ledger.** Every movement is a signed ledger line; balances are projections that can be rebuilt from history.
- **Two-sided handoffs.** Sender and receiver both confirm, so material in transit is never counted as available.
- **Reservations are claims.** Reserved stock is set aside for an order without moving, and no other order can take it.
- **Idempotent, concurrency-safe commands.** Retries and simultaneous actions never move stock twice.
- **Honest lineage.** Small parts are tracked as part groups, and the system never claims per-piece history it didn't record.
- **Typed quantities.** Sheets, pieces, scrap strips, area and weight are never added together.
- **Events and tasks.** Business facts are recorded as versioned events in the same transaction; exceptions become tasks that one person claims.
- **Independent solver validation.** Cutting layouts from [PackingSolver](https://github.com/fontanf/packingsolver) are checked before a planner can release them.

## Roadmap

| Release | Goal |
| --- | --- |
| **A — Private vertical slice** | The full two-order story runs end to end, the numbers reconcile after every step, and retries are safe. |
| **B — Trust and exception** | Event timeline, task inbox, the mid-production customer change, operator help requests, simple report corrections. |
| **C — Shareable demo** | A guided walkthrough of about three minutes, live updates, resettable demo data and a public deployment. |

What's modeled but not yet scheduled, and why, is in the [release map](<vault/Release Map.md>).

## Stack

A TypeScript monorepo (pnpm and Turborepo) on Node 24: NestJS for `api`, `events` and the solver worker, raw SQL through node-postgres on PostgreSQL 18, Socket.IO for live updates, and Vue 3 for the web app, all behind nginx under one Docker Compose file. Hosting is deferred. The reasons are in the [architecture decisions](docs/adr/README.md), and how it fits together in [architecture.md](docs/architecture.md).

## Run it

Needs Node 24, Corepack (for the pinned pnpm) and Docker. `solver-worker` copies PackingSolver from a private GHCR image, so log in once: `gh auth refresh -s read:packages`, then `gh auth token | docker login ghcr.io -u <your GitHub login> --password-stdin`.

```shell
pnpm check             # install, then typecheck, lint, test and build every package (Turborepo, capped concurrency)
pnpm test:integration  # the database tests against PostgreSQL in Docker: migrations, snapshot, deploy gate, row-level security, a live solve
pnpm db:setup dev      # a fresh machine's one migration command: local passwords, roles, then every migration
SEED_ALLOWED=true pnpm db:seed dev   # the demo workspace and its plant, after the stack is built (dev and staging only)
docker compose up      # the whole stack; `pnpm stack:smoke` does the last two steps and checks every service is healthy
pnpm test:e2e          # browser tests (Playwright, Chromium) against the running stack; after `pnpm stack:smoke`
pnpm test:e2e:prod     # the @prod browser tests (sign-in, picker, throttling, Admin view): api out of demo mode, admins bootstrapped per run (scripts/e2e-prod.sh)
```

The browser tests live in `e2e/` and need the stack, so `pnpm check` only typechecks and lints them. Run `pnpm --filter @shearpath/e2e exec playwright install chromium` once to fetch the browser. They default to `http://127.0.0.1:8420`; set `E2E_BASE_URL` to point them elsewhere. The specs in `e2e/tests/next/` run against web-next on `http://127.0.0.1:8421` (`E2E_NEXT_BASE_URL`). A failed run leaves its report in `e2e/playwright-report/` (open it with `pnpm --filter @shearpath/e2e exec playwright show-report`).

Migrations are applied by a person, one environment at a time ([runbook](docs/runbooks/migrations.md)). The stack listens on `localhost:8420` (`PROXY_PORT`): the web app at `/`, the API at `/api/v1`. Until the cutover, `localhost:8421` (`PROXY_NEXT_PORT`) serves the Next.js app being built to replace it ([ADR 0023](docs/adr/0023-nextjs-mui-static-frontend.md)), with the same API; `pnpm --filter @shearpath/web-next dev` runs it with hot reload on `localhost:3001`, forwarding `/api` and `/socket.io` to that port. `docker compose down` stops it. The layout is in [architecture.md §2](docs/architecture.md#2-code-structure): deployable services in `apps/`, one package per context and the shared kernel in `packages/`, and repository-wide checks (package boundaries, secret-shaped text) in `checks/`.

## Working on this repo

- Branches: work happens on short-lived branches merged into `staging`; `main` holds released versions and only changes through pull requests.
- Versions follow [SemVer](https://semver.org) and are cut by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org). See the [changelog](CHANGELOG.md).
- Secrets: no credential is committed, not even a local default ([ADR 0021](docs/adr/0021-secrets-from-the-environment.md)). After cloning, install GitGuardian's [ggshield](https://github.com/GitGuardian/ggshield) as this repository's pre-commit hook, so a secret is caught before it enters history: `pipx install ggshield`, `ggshield auth login`, then `ggshield install --mode local` in the clone. Install it per repository, not globally (`--mode global` would send every repository's commits on the machine to GitGuardian). `pnpm check` also fails on secret-shaped text that scanners misread.
- Worktrees: every checkout shares one Compose project, so one PostgreSQL volume and its passwords. In a git worktree without a `.env`, `pnpm env:init` (and every command that runs it) links `.env` to the main checkout's, so all of them use the same passwords.
- The knowledge vault opens in [Obsidian](https://obsidian.md): choose **Open folder as vault** and pick `vault/`. The original design documents are kept unchanged in [`vault/sources/`](<vault/Sources Index.md>).
