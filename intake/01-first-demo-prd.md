# Production Operations — First Demo PRD

**Status:** Proposed release scope · 29 September 2026  
**Source:** [Original draft](../production-operations-prototype-prd.md), preserved unchanged  
**Audience:** Avi, product/design collaborators, and the implementation team

## Product brief

Build a shareable fictional factory demo showing that an imported order can become a material-backed cutting plan, physical stock can move through stations, actual production can be reported, and a manager can trace finished units back to source stock. This is a portfolio demonstration for hiring managers and prospective customers, not a production MES deployment.

**Primary user journey:** A viewer follows two orders from imported demand through one shared guillotine run. A warehouse role dispatches two reserved sheets, a receiving role confirms arrival, an operator records the cut, a second operator folds one item group, and a manager sees reconciled balances, progress, and lineage. The viewer can switch among fictional role views without credentials. Role switching is a demo device, not production authentication.

## Outcome and release boundaries

| Release | Outcome | Included | Exit condition |
| --- | --- | --- | --- |
| A — Private vertical slice | One complete, inspectable end-to-end scenario | Seeded/imported orders, raw receipt, one shared guillotine plan and reservation, two-sided stock issue, actual cut report, group movement, folding, finished placement, basic manager trace | The numerical scenario below reconciles after every step; retries do not duplicate a movement or report |
| B — Trust and exception | Demonstrate the system handles one meaningful disruption | Durable event timeline, role task inbox/claim, one seeded label failure and recovery, correction preview for a simple case, validation and history | A viewer can identify who owns the exception and explain its resolution without changing historical facts |
| C — Shareable portfolio demo | Make the result understandable to an unfamiliar visitor | Guided walkthrough, responsive views, prompt updates, resettable fictional dataset, concise README, isolated or safely reset sessions | A new viewer can complete the guided flow in about three minutes and explain stock and order outcomes |

**Out of this release:** ERP synchronization, real label-provider integration, machine telemetry, purchasing, costing, scheduling, multi-site operation, assembly, irregular nesting, advanced rework, automatic correction of dependent downstream activity, and production-grade identity management. The underlying model may reserve room for these without promising a working UI now.

## Confirmed demo scenario

- One warehouse lot: **10 aluminum sheets**, each 1000 × 1500 × 2 mm. Sheet count is authoritative; do not infer exact mass from dimensions.
- Imported order O-101: **8** panels of 500 × 500 mm, route guillotine → folding → finished goods.
- Imported order O-102: **6** blanks of 300 × 500 mm, route guillotine → finished goods.
- Planner reserves **2** sheets and approves one shared guillotine layout. The demo profile assumes zero trim and kerf and axis-aligned cuts. On each sheet: four A panels, three B blanks, and one 100 × 500 mm scrap strip. Geometry: 4×500×500 + 3×300×500 + 100×500 = 1000×1500 mm².
- The warehouse dispatches and the station receives both sheets. The operator reports one grouped run consuming 2 sheets and producing 8 A, 6 B, and 2 scrap strips. Output A and B use distinct counted handling groups and order allocations. A moves to folding and eight good units finish; B moves to finished goods as six good units.

| Milestone | Warehouse sheets | Station raw sheets | A WIP | B WIP | A finished | B finished | Scrap strips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Receipt | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| Issue and receipt | 8 | 2 | 0 | 0 | 0 | 0 | 0 |
| Cut | 8 | 0 | 8 | 6 | 0 | 0 | 2 |
| Fold A | 8 | 0 | 0 | 6 | 8 | 0 | 2 |
| Place B | 8 | 0 | 0 | 0 | 8 | 6 | 2 |

Scrap strip count is a separate typed measure; it must never be summed with sheets or finished pieces. The original draft has further inventory and area/weight rules.

## User tasks and acceptance

| Actor | Task | Acceptance evidence |
| --- | --- | --- |
| Order reviewer | Import and accept two valid fictional orders | Each order has a unique order-owned item definition and an immutable accepted revision; invalid input shows a specific error |
| Planner | Select both demands, review a solver candidate, reserve two sheets and release the job | One approved layout and reservation link to both orders; solver result alone does not move stock; release references a versioned cutting profile |
| Warehouse dispatcher | Confirm two sheets left the warehouse | Warehouse 8, transit 2, station 0; repeating the command leaves balances unchanged |
| Station receiver | Confirm two sheets arrived | Transit 0, guillotine input 2; the operator cannot consume stock before receipt |
| Cutting operator | Report actual cut and two order allocations | Raw station input 0; A 8 and B 6 are separate traceable groups; two scrap strips; each output traces to the same raw lot and run |
| Follow-up operator | Receive and fold A group | Eight A finish; B remains separate; folding never consumes or credits B |
| Manager | Inspect stock and progress | Sees warehouse 8, A finished 8, B finished 6, typed scrap 2, and source-to-finish timeline for each order |
| Exception resolver (B) | Claim and resolve seeded label incident | One actionable incident task, atomic claim, retry/reconcile result, immutable task history, then allowed B movement |

Every accepted physical action records actor, time, stable IDs, and an event. Business action and its ledger changes commit together. Transferring stock never consumes it. A duplicate request cannot double-count. An unknown or invalid state blocks the unsafe action and explains why.

## Experience and measurement

The opening screen states that all data is fictional and offers a guided route through planning, warehouse issue, cutting, folding, manager trace, and the optional task exception. Show role context before each action, visible previous/next state, and a link from each metric to source events. Refresh after accepted actions within a few seconds; a second browser should converge without manual data entry.

**Success checks:** (1) a new viewer can identify what to click within one minute; (2) can complete the guided story in roughly three minutes without assistance; (3) can answer “where are the other eight sheets?”, “which raw lot made O-101?”, and “why is B delayed during a label failure?” from the UI; (4) all balances and order counts match the table. These are proposed usability targets to validate with a few observers, not measured claims.

## Open release choices

1. Confirm how much of the solver must be live in release A: an invoked PackingSolver guillotine adapter versus a precomputed, validated candidate shown through the same interface. The full PRD intends a live adapter for the first demo; verify packaging and runtime before committing the private-slice milestone.
2. Choose the precise fictional role-switch presentation and reset isolation for public visitors. Neither confers real authorization.
3. Confirm the first exception script. The current candidate is one external label failure on B, followed by task claim and recovery. Use a fictional adapter; no real provider integration is required.
4. Define the observable shape of the scrap record (two 100 × 500 strips and classification), and whether strip weight is omitted or given an explicit source.

**Product rule:** New requirements enter a named release only when they improve this end-to-end story or resolve a correctness risk. The [discovery record](02-discovery-and-decisions.md), [domain specification](03-domain-and-workflows.md), and [technical specification](04-technical-specification.md) contain the deeper design and future options.
