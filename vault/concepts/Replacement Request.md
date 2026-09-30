---
type: concept
subsystem: [inventory, planning]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Replacement Request

An operator's request for replacement material after damage, created immediately without waiting for verification.

States: requested → warehouse presents candidates → planner selects or reports shortage → allocated → issued → in transit → arrived → resumed.

## Rules
- **Warehouse first:** inspects physical stock and presents candidate lots with usable, unreserved quantities, or reports none. The warehouse does not choose.
- **Planner second:** selects one or more lots from that list with a quantity each, checks impact on other orders, and approves or revises the plan.
- The candidate list is versioned; a changed work order or list invalidates a selection.
- After selection, one atomic recheck commits every selected allocation together. If any candidate is no longer free, the request returns to the warehouse; it never partially commits.
- Replacing a pinned lot, changing spec, or exceeding tolerance requires a work order revision.
- Neither party can draw another order's reserved stock.
- Each selected lot gets its own [[Two-Sided Transfer]] and trace. History shows which units came from original versus replacement lots.

## Related
- [[Damage Case]]
- [[Lot Selection Policy]]
