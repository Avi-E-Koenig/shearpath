---
type: concept
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Production Report

The operator's record of **actual** work in a production run: input consumed (by source lot), good output (by item, order allocation and part group), rejects, scrap and remnants, against a released work order revision.

## Rules
- Only received station input can be consumed. The operator picks received input and a released layout.
- Stock deduction, output creation, lineage, variance and event commit atomically ([[Stock Ledger]]).
- Input and output quantities are stated explicitly; sheets are never converted to pieces by ratio ([[Typed Quantity]]).
- **Reporting granularity:** the operator chooses per-sheet reporting (each sheet's input, output, scrap, remnant) or a grouped report for several sheets under the same layout, operation and spec. An exceptional sheet can be reported alone and the rest as a group. The UI shows the resulting trace level before submission ([[Traceability Granularity]]).
- Follow-up processing may process part of a group: processed units advance route state; the rest stay at station input.
- Inventory follows the report, not the plan. Deviation from expected yield is visible ([[Output Variance]]).
- A run may draw from several source lots; input lines are kept per lot.
- Corrections preserve the original granularity ([[Production Report Correction]]).

## Related
- [[Cutting Job]]
- [[Leftover Disposition]]
