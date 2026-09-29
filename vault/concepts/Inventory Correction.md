---
type: concept
subsystem: [inventory]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Inventory Correction

The inventory controller investigates discrepancies and posts reasoned adjustments: counted adjustments, transfer resolutions, damaged-stock moves, or lot-identification fixes. Each records reason, evidence, actor and links to the affected transfer and orders.

## Rules
- Corrections post compensating [[Stock Ledger]] entries; original confirmations stay visible.
- A count adjustment cannot silently free or reassign reserved stock. If a correction makes a [[Reservation]] infeasible, the affected order becomes a planning exception.
- Approval thresholds for high-impact corrections are open: [[Inventory Loss Approval Thresholds]].

## Related
- [[Two-Sided Transfer]]
- [[Damage Case]]
- [[Production Report Correction]] for fixing production reports.
