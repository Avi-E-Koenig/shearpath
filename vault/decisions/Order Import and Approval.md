---
type: decision
subsystem: [ordering]
status: accepted
aliases: [Order Intake and Approval]
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Order Import and Approval

- **Decision:** The first demo imports orders from a fictional external system, preserving source IDs and revision history. CSV/JSON upload and HTTP API share one validation, idempotency and mapping pipeline. The order approver accepts or rejects valid imports, per order or per line; partially accepted orders expose only accepted lines. Feedback upstream is manual (phone or email); the API offers status lookup. Invalid records are strictly rejected with field errors; no clarification state bypasses validation.
- **Original decisions:** 62, 63, 64, 65, 66, 67
- **Date:** 2026-09-29
- **Rationale:** Import history and approval must precede planning.
- **Affects:** [[Order Import]], [[Order Approval]]
- **Revisit when:** a real upstream integration is considered.
