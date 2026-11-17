---
type: concept
status: accepted
release: A
sources: ["[[Technical Specification]]", "[[Original Draft PRD]]", "[[First Demo PRD]]"]
updated: 2026-10-07
---
# Verification Gates

Tests the implementation must pass. Automated checks focus on concurrency, retries, conservation and reconciliation.

| Gate | Example |
|---|---|
| Conservation | 10 taken in, 2 issued and consumed, 8 remain; output geometry matches two sheets; scrap count typed separately |
| Two-sided transfer | Concurrent or retried dispatch and receipt cause one movement per side; station can't process before receipt |
| Mixed output | One run links both orders to the same raw lot without deducting it twice |
| Role and claim | Two competing claims yield one owner; a former owner can't act after an accepted takeover |
| Failure isolation | Label or notification failure leaves committed stock intact, with a visible retryable exception |
| Projection | Manager figures reconcile with ledger and reports after replay |
| Evolution | Older import, movement and event fixtures stay readable after an additive schema change |
| Live delivery | An event arriving during replay or subscription setup reaches the client once and in order; a sender crash before the emit or before its checkpoint still delivers; adapter loss forces a replay |
| Database rules | Row-level security hides other workspaces; ledger lines can't be updated or deleted; the app role can't bypass row-level security |
| Migrations | Every migration survives a round trip; a failed batch is reversed only as far as it got; the committed schema snapshot matches |

## Rules
- The [[Two-Order Guillotine Scenario]] balance table is the primary reconciliation test; balances must match after every command that touches the ledger.
- Also cover transaction rollback, unit-safe processing, and correction dependencies.
- **The gates run on every pull request (2026-10-06, user).** The backend suite runs in CI as the required **Backend tests** check ([.github/workflows/ci.yml](../../.github/workflows/ci.yml)). A pull request into `staging` or `main` can't merge until it passes. Only the post-release back-merge may bypass it.
  - Since #82 (2026-10-07, the walking skeleton's first PR) it runs the root workspace: `pnpm check` (typecheck, lint, tests and build of every package), then `pnpm stack:smoke`, which builds the Compose stack, waits until every service is healthy, and checks `/` and `/api/v1/health` through the proxy. Since #85 every service has a health check (the proxy's fetches both routes), and the script fails if any service isn't `healthy`, because `docker compose up --wait` accepts a service without a check as merely running. The [[NestJS Discovery Spike]]'s suite no longer runs in CI.
  - As the skeleton adds the database (#34, PR 2 onward), the database, migration and live-delivery gates run against a real PostgreSQL 18, not mocks.
  - Since #87 (2026-10-15), CI runs `pnpm test:integration` between `pnpm check` and the smoke test. It bootstraps the roles on the Compose PostgreSQL, then runs the migration gates and the first database rules against scratch databases:
    - the round trip, and the schema snapshot check, owners and grants included
    - `deploy:check`, including a missing older-timestamped migration
    - the services' startup check
    - a failed batch reversed only as far as it got
    - `shearpath_app` seeing only its transaction's workspace
  - The smoke test now starts with `pnpm db:setup dev`, so it also proves the fresh-machine path.
  - Since #97 (2026-10-15), the API is tested end to end against a scratch database: the session cookie, idempotent intake, stored refusals, per-field validation, and a retired workspace. The smoke test also seeds the demo and joins it through the cookie via the proxy.
  - Since #99 (2026-10-17):
    - an issue racing a cancellation of the same reservation, where exactly one wins (one of #34's done-when items)
    - racing dispatch and receipt confirmations, and the same confirmations at READ COMMITTED, where only the conditional updates stop a double move
    - short receipts
    - demo step 4 over REST
  - Since #95 (2026-10-15), the smoke test ends by moving `api` to a new IP and checking that the proxy still reaches it. nginx now resolves its upstreams through Docker's DNS at request time (#91). Throwaway containers take the freed address, because Docker otherwise hands a recreated container its old IP and the check would prove nothing. Since #100 (2026-10-17), placeholders start until one actually holds that address. The proxy caches DNS answers for 1 s, not 10 s: a 10 s cache measured 1.3–1.7 s of 502s after `api` moved, and 1 s measured none.
  - Since #89 (2026-10-15), the integration tests also cover the platform:
    - serialization retries
    - racing duplicate idempotency keys, which run once
    - stored refusals
    - an event that commits late, numbered later instead of skipped
    - an outbox publisher SIGKILLed mid-batch and restarted, which gives every event exactly one number (two of #34's done-when items)
    - a database connection lost mid-command, which commits nothing even when the handler carries on (#90)
  - Since #93 (2026-10-15), each context package has its own database tests in `test/integration/`, run by `pnpm test:integration`:
    - two reservations racing for the last sheet, of which exactly one wins (one of #34's done-when items)
    - append-only ledger grants
    - no negative balance
    - the reserved-total backstop
    - a replay of the ledger lines that matches the stored balances
  - New tests are mutation-checked, judged by the test run's exit code: unhandled errors fail a run without failing any single test.
  - Lint enforces the package boundaries: a package is reached only through its published API, the shared kernel and `solver-adapter` depend on no context, packages never import apps or `@nestjs/*`, and any new folder in `packages/` is treated as a context.
  - Release-please PRs get the check too (2026-10-07). GitHub doesn't start workflows for PRs opened with the default `GITHUB_TOKEN`, so release-please opens them with a token from the `shearpath-release-bot` GitHub App ([.github/workflows/release-please.yml](../../.github/workflows/release-please.yml)), read from the `RELEASE_APP_CLIENT_ID` and `RELEASE_APP_PRIVATE_KEY` repository secrets. Before this, v0.1.5's release PR had no checks and needed the bypass (#74). See [[Release Automation]].
- **Browser checks with Playwright (2026-10-07, user).** The web app is tested in a real browser with Playwright against the Compose stack, and the agent uses Playwright to inspect the UI while it works on any issue that changes what the browser shows, adding a test and putting a screenshot or the run in the PR. The setup is [#84](https://github.com/Avi-E-Koenig/shearpath/issues/84); the tests for the demo's role views arrive with the views (#34, PR 5). This starts the "end to end" level of [architecture §7](../../docs/architecture.md) early, against the local stack instead of staging.

## Related
- [Architecture §7, testing strategy](../../docs/architecture.md)
- [[Idempotent Command]]
- [[Contract Evolution]]
