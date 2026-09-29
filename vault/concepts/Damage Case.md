---
type: concept
subsystem: [inventory, production]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Damage Case

Damage found in the warehouse, in transit, at station input or in WIP. The finder reports lot or handling unit, item, quantity, location, condition and affected order when known.

States: reported → quarantined → assessed → resolved.

## Rules
- **Reporting puts the stated quantity on hold in the same transaction.** On hand is unchanged, but free quantity drops, and concurrent issue or processing cannot consume it.
- The undamaged remainder stays usable.
- The inventory controller verifies quantity and disposition: return to usable stock, rework, scrap or loss, supplier return, or unresolved hold.
- Good units already produced stay credited; the order is never restarted.
- The report immediately alerts the order's planner, provisionally: it never claims a final loss before assessment. The inventory controller gets an investigation task.
- Recovery runs in parallel through a [[Replacement Request]]; the order may resume before the damage case closes.
- In the first prototype, show damage and replacement for raw sheets at a station; WIP rework is deferred ([[Reject and Rework Disposition]]).

## Related
- [[Inventory Correction]]
- [[Notification Rule]]
