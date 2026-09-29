---
type: concept
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Two-Sided Transfer

One physical handoff with two confirmations on **one** transfer record: dispatch and receipt. They are not two independent stock movements.

| State | Trigger | Stock is at | Who acts next |
|---|---|---|---|
| Requested | Released plan requests material | Source | Dispatcher |
| Left | Dispatcher confirms departure | In transit | Receiver |
| In transit | Continuing state until receipt | Transit location; never free | Receiver or custodian |
| Arrived | Receiver confirms quantity | Destination (e.g. station input) | Operator |
| Partially arrived / discrepancy | Receipt < dispatch, or unverifiable | Confirmed part at destination; rest stays in transit | Operator processes received part; inventory controller investigates |

## Rules
- Dispatch moves stock source → transit in one transaction; receipt moves transit → destination once. Only received stock can be processed.
- Transfer never consumes stock. Total on hand across source, transit and destination is constant.
- Physical arrival without confirmation stays visible as in transit. Record confirmation time and claimed arrival time separately.
- Partial receipts are allowed as long as their total never exceeds dispatched quantity. The unconfirmed remainder stays in transit until the inventory controller records its disposition ([[Inventory Correction]]).
- Each side uses an idempotency key and a uniqueness constraint per transfer and side; a conditional version update allows at most one movement per side ([[Idempotent Command]]).
- If receipt arrives before dispatch commits, keep a pending receipt or return a retryable state; never create station stock twice.
- Each confirmation needs its own [[Functional Role]] and records its actor.

## Related
- [[Location]]
- [[Two-Party Handoff Authorization]]
