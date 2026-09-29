---
type: concept
subsystem: [ordering, planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Order Item

A unique item definition owned by one order line: its own identifier, cut dimensions (width, length, thickness/material spec), rotation restrictions, unit and quantity.

## Rules
- Two order items with identical geometry are still distinct demand and inventory. Output never pools across orders silently.
- A reusable template may prefill fields, but applying it copies a snapshot; editing the template later changes nothing already created.
- Correcting dimensions creates a new item revision. Unreleased solver candidates built on the old revision go stale; released layouts and produced stock keep their snapshot.
- Accepted revisions are immutable.
- The unique order item stays the parent identity through cutting and follow-up work ([[Handling Unit]]).
- Moving produced units to another order item needs an explicit, audited planner reallocation with compatibility checks.

## Related
- [[Order Import]]
- [[Production Batch]]
