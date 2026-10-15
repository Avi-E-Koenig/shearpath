---
type: concept
subsystem: [planning, inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]", "[[NestJS Discovery Spike]]"]
updated: 2026-10-06
---
# Reservation

A quantity claim for an order, work order or work order revision. It holds real stock capacity but **does not move stock**.

| Scope | What is committed | What the warehouse may pick |
|---|---|---|
| Pinned | Quantity from one named lot | Only that lot's reserved quantity |
| Flexible | Quantity of an exact material spec across a defined pool | Any conforming lots; the actual lots are bound and recorded at issue |

## Rules
- Reserved quantity is unavailable to every other order under every [[Lot Selection Policy]].
- **Reservation gate:** no work order or operation may start without an active reservation sufficient for its input. A work order released without one is *awaiting reservation*.
- The planner decides when to reserve (before or after release) and how much, per [[Work Order]].
- Raw input is reserved in its own unit (sheets), derived from planned quantity and layout yield with explicit rounding. "Reserve 40 finished units" is not a sheet claim.
- At issue, flexible claims bind atomically to lot lines while every other pinned and flexible claim stays satisfiable. If not, issue is blocked with an exception.
- Prototype simplification: exact-spec pools that never overlap, so no sheet is double counted.
- **Release A pins every reservation to one lot** (user, 2026-10-15; #93). Flexible claims and their binding at issue come later.
- Issuing for the owning operation dispatches the reserved stock and marks the reservation issued, in one transaction; from then on the ledger tracks the stock in transit or at the station, and it is no longer free.
- Cancelling a work order cancels its unissued reservations; issued material needs an explicit return.
- Downstream operations need produced, allocated WIP, not a reservation of hypothetical future output.
- Reserve, cancel, reallocate and issue recheck balances transactionally so two people can't promise the same quantity. Inventory also keeps a **stored reserved total**, updated in the same transaction, with a check that it never exceeds on-hand stock: a backstop that catches over-reservation even where the claims alone couldn't ([ADR 0011](../../docs/adr/0011-serializable-stock-commands.md)). The discovery spike showed free stock computed only from the sum of claims has none.
- Implementation uses typed references with enforceable constraints, not an overloaded `lot_id_or_pool_id` field.

## Related
- [[Reservation Reallocation Authority]]
- [[Cutting Job]]
