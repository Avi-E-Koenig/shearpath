---
type: concept
subsystem: [production]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Production Report Correction

Fixing a wrong production report without deleting history: a correction is a new linked transaction that states old and new values and adjusts balances atomically. The original stays visible.

## Rules
- **Self-correction:** the operator may correct their own report only while the station's work for that job is open **and** the affected output hasn't moved, been reserved downstream or been processed.
- After whichever cutoff comes first, the operator can only request a correction; the approve-production-correction role must approve before metrics change. No time limit applies otherwise.
- **Impact preview:** before deciding, a dry run shows before and after for input balances, part groups, downstream quantities, reservations, order progress, scrap and dashboard figures, and lists conflicts (such as output already consumed downstream).
- The approver may approve only an executable, conflict-free correction; deny with a reason; or request a coordinated plan with other roles. The approver doesn't gain those roles' permissions. Approval can't invent missing stock.
- The preview records report, stock and work order versions; if any changed by approval time, it must be regenerated.
- **First prototype scope:** preview and execute only quantity corrections with no downstream dependency. Complex cases show impact and conflicts and create a manual-resolution task.

## Related
- [[Inventory Correction]]
- [[Stock Ledger]]
