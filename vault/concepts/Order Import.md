---
type: concept
subsystem: [ordering]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Order Import

Orders and item lines arrive from a fictional upstream system by **CSV/JSON file upload or HTTP API**. Both transports normalize into one canonical import command, one validation pipeline, one mapping, and one outcome log.

## Rules
- Each record keeps source system, source order ID, source line ID, source revision or timestamp, original payload, and transport origin, in a mapping separate from internal IDs.
- **Strict validation:** a missing, malformed, contradictory or out-of-range field rejects that record with field-specific errors. Nothing is guessed or "repaired". Valid lines in the same batch may proceed; an order with no valid lines can't be accepted.
- Failed attempts are kept with their errors for audit; a corrected upstream revision can retry.
- A valid import enters **pending order approval**, not the planning queue ([[Order Approval]]).
- Reimporting the same source key and revision is idempotent across both transports.
- A changed upstream item never rewrites a released job, inventory or history. It creates a proposed item revision for approval, then a planner exception to reconcile. The planner is alerted as soon as a change to an in-production order arrives, before approval. Release B demonstrates this with a revised O-101 ([[Mid-Production Change Story]]).
- Importers and approvers cannot cancel reservations or reassign WIP.
- An import batch records counts, source version and traceable outcomes. A seedable fictional source lets the demo replay intake.
- Units must be declared: [[Dimension Units and Precision]].
- Imported due dates and priorities are displayed as reference only ([[Scheduling Scope]]).

## Related
- [[Order Item]]
