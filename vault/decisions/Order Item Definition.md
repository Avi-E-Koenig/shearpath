---
type: decision
subsystem: [ordering,planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Order Item Definition

- **Decision:** Item dimensions are defined with the order; the solver uses a versioned order-line item definition. Each order item has unique identity; templates only prefill. Identical geometry never pools output across orders.
- **Original decisions:** 60, 61
- **Date:** 2026-09-29
- **Rationale:** Order-owned identity keeps traces and allocations unambiguous.
- **Affects:** [[Order Item]]
- **Revisit when:** shared catalog items are considered.
