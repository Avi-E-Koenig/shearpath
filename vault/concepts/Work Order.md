---
type: concept
subsystem: [planning]
status: accepted
release: A
aliases: [Production Batch, Production Plan, Plan]
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-30
---
# Work Order

A quantity of one [[Order Item]] planned to go through its route together. It answers **what, how, where and from what** before work starts: the quantity, the route of operations, the stations able to perform them, the material specification, the layout and expected yield, expected scrap and remnants, and the [[Lot Selection Policy]].

Status: draft → released → completed / cancelled, with a revision number.

## Rules
- The planner may split an order item into several work orders (for example 100 parts into a work order of 40 and an unplanned 60), each reserved and started separately.
- Work orders for the same order item may use different layouts and lots; each keeps its own lineage.
- Planned quantities across active work orders can't exceed the order item's remaining demand unless overproduction is explicitly approved.
- Only a released revision can execute, and only once the input of its [[Cutting Job]] is reserved ([[Reservation]]).
- Planned quantities are expectations, never stock movements. Actual quantities come from production reports.
- Any change after release creates a new revision with a reason; existing records keep pointing at the revision they used. In-flight parts on a revised work order: see [[Work Order Revision]].
- A work order can progress partly through its route while the rest waits at another operation.
- Its first operation draws raw material through a cutting job; later operations receive identified part groups from the previous operation.

## Related
- [[Cutting Job]]
- [[Order Item]]
