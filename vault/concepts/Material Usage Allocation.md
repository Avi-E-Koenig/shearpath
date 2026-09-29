---
type: concept
subsystem: [production]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Material Usage Allocation

A **derived view**, never an extra stock deduction: how a shared run's input contributed to each order's outputs. It can show net part area (or weight from the spec), share of input area, and the method used to spread kerf and shared waste.

## Rules
- Physical consumption stays one ledger deduction per source line.
- Every figure is labeled with its method and completeness. Missing dimensions, density or scrap measurements make it *estimated/incomplete*; never invent exact kilograms per order.
- Cost apportionment can later reuse this lineage with an explicit valuation method.

## Related
- [[Cutting Job]]
- [[Traceability Granularity]]
