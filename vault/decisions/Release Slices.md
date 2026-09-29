---
type: decision
status: draft
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]"]
updated: 2026-09-29
---
# Release Slices

- **Decision:** Proposed. Three releases, following the [[First Demo PRD]]:

| Release | Outcome | Exit condition |
|---|---|---|
| A — Private vertical slice | The full [[Two-Order Guillotine Scenario]] end to end: import, receipt, shared plan and reservation, two-sided issue, cut report, group movement, folding, finished placement, basic manager trace | Balances reconcile after every step; retries don't duplicate a movement or report |
| B — Trust and exception | Durable event timeline, task inbox and claim, one seeded label failure and recovery, simple correction preview, validation and history | A viewer can identify who owns the exception and explain its resolution without changing history |
| C — Shareable portfolio demo | Guided walkthrough, responsive views, prompt updates, resettable dataset, README, safe session reset | A new viewer completes the guided flow in about three minutes |

- **Date:** 2026-09-29
- **Rationale:** New requirements enter a release only if they improve the end-to-end story or resolve a correctness risk.
- **Affects:** [[Functional Requirements]], [[Demo Experience]]
- **Revisit when:** release A is complete.

## Conflicts
- [[Original Draft PRD]] defines B as "Trust": validation, idempotency, movement ledger, lot lineage, history and correction policy, and C as presentation (live update, history screen, polish, reset, walkthrough). [[First Demo PRD]] moves idempotent retries into A and redefines B as "Trust and exception" with the task inbox and label failure. Unresolved.
- [[Original Draft PRD]] says to publish only after B and the basic safeguards in C; which B it means differs between the two sources. Unresolved.
- [[Original Draft PRD]] calls the label-failure exception "not a dependency for the core happy path"; [[First Demo PRD]] makes it release B's acceptance evidence. These are compatible if B is the exception release, but depend on the conflict above.
