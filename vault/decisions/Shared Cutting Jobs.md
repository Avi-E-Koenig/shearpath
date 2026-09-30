---
type: decision
subsystem: [planning,production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Shared Cutting Jobs

- **Decision:** One cutting job, layout and run may produce multiple items for order items across orders. Raw consumption is recorded once; outputs are allocated separately. Detailed source-to-layout-to-order usage and calculated material share are exposed, labeled by method and completeness; cost allocation is later. This is in the first shareable demo.
- **Original decisions:** 33, 34, 50
- **Date:** 2026-09-29
- **Rationale:** Nesting demand together improves material use and is the demo's central story.
- **Affects:** [[Cutting Job]], [[Material Usage Allocation]], [[Two-Order Guillotine Scenario]]
- **Revisit when:** cost allocation is added.
