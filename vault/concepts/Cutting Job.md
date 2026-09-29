---
type: concept
subsystem: [planning, production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[First Demo PRD]]"]
updated: 2026-09-29
---
# Cutting Job

One shared material input, layout revision and physical run that produces different items for several order lines, including lines from different orders. It exists so demand can be nested together for better material use.

## Rules
- The job owns the raw-material reservation, selected input lots, physical run, scrap and remnants. Contributing batches must not each reserve the same sheets again.
- Each **output allocation** names an order line or batch, item, planned quantity and downstream route.
- Raw consumption posts once; outputs are allocated separately into separately labeled [[Handling Unit]]s. A cut item linked to one order can't silently move to another.
- Starting the job requires its shared reservation, and every included batch must be released and eligible.
- A short output affects only that output's batch ([[Output Variance]]).
- How input contributed to each order is a derived view: [[Material Usage Allocation]].

## Related
- [[Layout Candidate]]
- [[Two-Order Guillotine Scenario]]
