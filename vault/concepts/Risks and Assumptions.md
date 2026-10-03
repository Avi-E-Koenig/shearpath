---
type: concept
status: draft
sources: ["[[First Demo PRD]]", "[[Technical Specification]]", "[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Risks and Assumptions

One register for risks that were spread across the intake documents, plus those raised in the docs review ([issue #1](https://github.com/Avi-E-Koenig/shearpath/issues/1)). Likelihood and impact are rough judgments (low, medium, high), to revisit at each release.

## Risks

| # | Risk | Likelihood | Impact | Mitigation | Watch for |
|---|---|---|---|---|---|
| R1 | The native [[PackingSolver]] binary can't be packaged or run on the chosen host | Low (packaging verified by the [[Solver Packaging Spike]]; host still untested) | High | Spike before committing release A; fall back to a precomputed, validated layout labeled as such ([[Live Solver Versus Precomputed Layout]]) | Hosting step of the spike fails, or the host forbids containers or child processes |
| R2 | Scope creep: the model defines far more than release A needs | High | High | Tag every note with its release; new requirements enter a release only if they improve the story or fix a correctness risk ([[Release Slices]]) | A release A task touches remnants, consolidation, takeover or rule editing |
| R3 | Ledger or transfer bugs make balances disagree with the scenario | Medium | High | Build the [[Verification Gates]] first; the [[Two-Order Guillotine Scenario]] table is the first integration test | Any balance mismatch or duplicate movement in tests |
| R4 | Public visitors collide or abuse the shared demo (reset storms, junk data, cost spikes) | High once public | Medium | Isolated sessions or periodic reset; rate limiting ([[Role Switch Presentation]]) | Before release C goes public |
| R5 | Visitors can't follow the domain in about three minutes | Medium | High | Guided walkthrough; test with a few observers ([[Demo Experience]]) | Observers stall or can't answer the three trace questions |
| R6 | Reviewers read the design as over-engineered for a demo | Medium | Medium | State demo simplifications plainly; explain the "why" in ADRs | Interview or review feedback |
| R7 | Dimension precision differs between import, solver scaling and layout validation | Medium | Medium | Decide canonical precision and tolerance ([[Dimension Units and Precision]]) | Before the solver adapter is built |
| R8 | Real employer or customer data slips into the public repo | Low | High | Fictional data only; `vault-ingest` screens every source; review before going public | Any real company name, schema or record in a source |
| R9 | Public docs read as machine-written and undercut credit for the thinking | Medium | Medium | Write public-facing docs in the author's own voice ([issue #1](https://github.com/Avi-E-Koenig/shearpath/issues/1)) | Before the repo goes public |
| R10 | Hosting a database-backed live demo costs more or runs slower than expected | Medium | Medium | Choose hosting after the flow works; keep the stack simple ([[Initial Technical Stack]]) | Cold starts or bills during release C |

## Assumptions

| # | Assumption | How we'd know it's wrong |
|---|---|---|
| A1 | Hiring managers and prospective customers value domain depth when it comes with a working demo | Feedback focuses on missing basics rather than the model |
| A2 | The [[Two-Order Guillotine Scenario]] is rich enough to show the value of shared-sheet trace | Viewers don't see why the shared run matters |
| A3 | A fictional workshop is believable to people who know fabrication | Domain experts flag unrealistic flows |
| A4 | Zero trim and zero kerf is an acceptable demo simplification when stated openly | Experts dismiss layouts as unrealistic |
| A5 | The market need is real beyond the portfolio ([[Product Market Validation]]) | Interviews show no pull |
| A6 | One developer can deliver release A at the planned quality | Release A slips repeatedly |

## Related
- [[Release Slices]]
- [[Alternatives Landscape]]
