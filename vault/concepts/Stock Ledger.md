---
type: concept
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Stock Ledger

The append-only source of truth for physical stock. Each business transaction posts signed movement lines under one transaction ID. Balances are projections that can be rebuilt by replaying the ledger.

Movement kinds: opening, transfer, consume, produce, scrap, correction.

## Rules
- A posted entry is never mutated. Corrections post linked compensating entries; the original stays visible.
- A transfer posts equal and opposite lines, so it neither creates nor consumes material.
- Production posts the station-input deduction once, plus distinct output, scrap and remnant records, source-to-output links and an event, all in one commit.
- No lot or location may go below zero. Row and version checks plus uniqueness constraints enforce this under concurrency.
- A projected stock-position table may speed up reads but must reconcile with the ledger.
- Issue (warehouse to station) and consumption (deduction at processing) are separate facts.

## Related
- [[Inventory Position]]
- [[Idempotent Command]]
- [[Domain Event]]
