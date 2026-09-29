---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Typed Quantity

Every quantity carries an explicit unit and precision: sheets, pieces, scrap strips, kilograms, millimeters, area. Quantities of different kinds are never added together.

## Rules
- Sheet count is authoritative for issuing whole sheets. Weight is a separate figure with a stated source (measured or derived), never assumed exact.
- Never convert sheets to pieces with an implicit ratio. A production report states consumed input and produced output explicitly.
- Count, mass and area can each be reconciled, but separately.
- Observed, planned, estimated and derived values live in separate fields.
- Decimal quantities record their precision. See [[Dimension Units and Precision]].
- A leftover described as "0.4 sheet" is not enough to plan reuse; remnants need measured geometry ([[Remnant]]).

## Related
- [[Stock Ledger]]
- [[Leftover Disposition]]
