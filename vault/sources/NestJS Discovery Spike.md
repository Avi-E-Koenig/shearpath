---
type: source
status: accepted
updated: 2026-10-06
---
# NestJS Discovery Spike

- **Original:** [spikes/nest-discovery/README.md](../../spikes/nest-discovery/README.md) on `staging`. The spike is [issue #38](https://github.com/Avi-E-Koenig/shearpath/issues/38), done as #46–#53 and merged through PRs #54 and #56–#64; [ADR 0021](../../docs/adr/0021-secrets-from-the-environment.md) and PRs #66 and #67 followed for secrets.
- **Ingested:** 2026-10-06
- **Summary:** A throwaway proof that every technology the walking skeleton relies on works together end to end.
  - The nine items from #38 each run with one command (`pnpm item:<name>`) and each have a keep or change verdict.
  - Every change verdict became a decision, D1–D14. The user decided all fourteen as recommended on 2026-10-05, and they were carried into ADRs 0011–0013, 0015 and 0017–0020 and [architecture.md](../../docs/architecture.md).
  - Each sub-issue went through its own review with ChatGPT/Codex, and every review ended resolved.
- **Surprises that changed decisions:**
  - `@socket.io/postgres-emitter` 0.1.1 (the latest) is silently incompatible with `@socket.io/postgres-adapter` 0.4 and 0.5, and can't confirm an emit.
  - dbmate's schema dump leaves out owners and grants.
  - A migration's reverse can't drop cluster-wide roles.
  - `current_setting` returns `''` after a transaction-local setting, which breaks a plain `::uuid` cast in a policy.
  - An interceptor can't store idempotency results atomically.
  - Vitest 5 makes `unplugin-swc` unnecessary.
- **Surprises in the tooling:**
  - `docker compose run` recreated the tmpfs database container unless given `--no-deps`.
  - GitGuardian flags secret-*shaped* text such as a `:?` error message, which led to a repo-wide guard in `pnpm check` and a per-repository ggshield pre-commit hook.
- **Hand-off:** the skeleton ([#34](https://github.com/Avi-E-Koenig/shearpath/issues/34)) builds on the decided form, not on the spike's code where the two differ.

## Derived notes
- [[Initial Technical Stack]]
- [[Idempotent Command]]
- [[Reservation]]
- [[Event]]
- [[Contract Evolution]]
