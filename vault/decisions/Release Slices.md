---
type: decision
status: accepted
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]"]
updated: 2026-09-29
---
# Release Slices

- **Decision:** Accepted by the project owner on 2026-09-29. Three releases, following the [[First Demo PRD]]:

| Release | Outcome | Exit condition |
|---|---|---|
| A — Private vertical slice | The full [[Two-Order Guillotine Scenario]] end to end: import, receipt, shared cutting job and reservation, two-sided issue, cut report, group movement, folding, finished placement, basic manager trace | Balances reconcile after every step; retries don't duplicate a movement or report |
| B — Trust and exception | Durable event timeline, task inbox and claim, one seeded mid-production customer change (work order revision, station notification and acknowledgment, surplus held), operator help requests, simple correction preview, validation and history | A viewer can identify who owns the exception and explain its resolution without changing history |
| C — Shareable portfolio demo | Guided walkthrough, responsive views, prompt updates, resettable dataset, README, safe session reset | A new viewer completes the guided flow in about three minutes |

- **Date:** 2026-09-29
- **Rationale:** The PRD is the newer thinking, and retry safety belongs in A because A's own exit condition requires it. The exception story gets a home (B) instead of floating outside every release. New requirements enter a release only if they improve the end-to-end story or resolve a correctness risk.
- **Affects:** [[Functional Requirements]], [[Demo Experience]]
- **Revisit when:** release A is complete.

## Resolved conflicts
- [[Original Draft PRD]] defined B as "Trust" (validation, idempotency, ledger, lineage, history, correction policy) and C as presentation; [[First Demo PRD]] moved idempotent retries into A and made B "Trust and exception". **Resolved 2026-09-29 in favour of the First Demo PRD.** The release table above is authoritative for where each of the original draft's trust items lands.
- The original draft's "publish only after B and the basic safeguards in C" now refers to the B above.
- Both sources made a label failure release B's exception. On 2026-09-29 it was replaced by the [[Mid-Production Change Story]] ([[First Exception Script]]); label outage handling moves to a later release.
