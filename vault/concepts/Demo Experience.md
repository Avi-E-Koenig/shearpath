---
type: concept
status: draft
release: C
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Demo Experience

What a visitor sees and does.

## Journey
The opening screen says all data is fictional and offers a guided route: planning → warehouse issue → cutting → folding → manager trace → mid-production customer change ([[Mid-Production Change Story]]). Each action shows its role context, the previous and next state, and a link from each metric to its source events. Guided actions include "Issue raw stock", "Cut material", "Move WIP", "Fold items" and "Reset demo".

## Success checks (proposed, to validate with a few observers)
1. A new viewer knows what to click within one minute.
2. The guided story takes about three minutes without help.
3. The viewer can answer "where are the other eight sheets?", "which raw lot made O-101?" and "what happened to O-101's two extra panels?" from the UI.
4. All balances match the [[Two-Order Guillotine Scenario]].

## Screens
- **Planner:** order, material and availability, layout revision, route, yield, labeling, release; shortages and planned versus actual.
- **Reservation decision:** claims, free quantity, affected orders, consequences before confirming.
- **Inventory control:** discrepancies, balances, transfer timeline, count entry, correction preview.
- **Damage recovery:** quarantined stock, remaining input, shortfall, replacement status.
- **Replacement review:** warehouse candidate list, then planner selection.
- **Warehouse:** issue requests, allowed lots, dispatch; in-transit and discrepancy transfers.
- **Operator:** incoming transfers, station queue, big input/output/scrap fields; tablet-friendly.
- **Supervisor:** four headline figures (finished this shift, WIP by stage, station queues, raw-material alerts), order progress, balances, recent movements.
- **Task inbox:** role-scoped tasks and takeover requests with context and links ([[Task]]).
- **History:** daily output trend and station breakdown.

## Rules
- Demo reset must protect one visitor from another (isolated sessions or periodic reset). See [[Role Switch Presentation]].
- The server owns all quantities and validation; the frontend never computes authoritative stock.

## Related
- [[Operational Metrics]]
- [[Shearpath Product Premise]]
