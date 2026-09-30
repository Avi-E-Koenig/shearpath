---
type: concept
subsystem: [inventory]
status: accepted
aliases: [Material Lot]
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Lot

Homogeneous source material received together: interchangeable sheets sharing grade, dimensions, thickness, unit and provenance. A lot has a stable internal ID; its scannable label is an external alias ([[External Label]]).

## Rules
- The position tracks sheet count and total weight separately. Count is authoritative for issuing whole sheets; weight states its source ([[Typed Quantity]]).
- A lot is created by one receipt transaction that validates specification, dimensions, unit, quantity, quality state and exact warehouse location, posts the opening movement and emits an event. A duplicate submission cannot create stock twice. See [[Raw Stock Intake]].
- Opening quantity is never edited directly; fixes use [[Inventory Correction]].
- Supplier or manufacturer references are provenance fields, not identity.
- A lot can be partly reserved. Its physical balance and its commitments are separate.

## Individual sheet identity
Give one sheet its own identity only when its state must be followed: partly processed, a unique reusable remainder, a quality issue, a measured variance, or a result that must be retraced. Otherwise consuming N interchangeable sheets from the lot is enough; the run records lot, layout, sheet count and outputs.

## Related
- [[Lot Split and Consolidation]]
- [[Reservation]]
