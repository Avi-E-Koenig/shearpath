---
type: concept
subsystem: [inventory]
status: accepted
release: later
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Lot Split and Consolidation

An issuer may split a lot's quantity into child lots, or combine quantities from several source lots into one new lot. Total physical quantity never changes.

## Rules
- Consolidation consumes stated quantities from each source and creates exactly their sum in a new lot, atomically, with one parent contribution record per source.
- Default compatibility is an **exact specification match**: grade, dimensions, thickness, unit and quality status. No implicit substitution.
- First implementation consolidates only free, unreserved quantity. Reserved contributions need an order-aware migration policy.
- Output from a consolidated lot traces to all parents with their quantities, but cannot claim which piece came from which parent ([[Traceability Granularity]]).
- The planner's candidate lists refresh after a split or consolidation.

## Related
- [[Material Lot]]
