---
type: decision
subsystem: [planning,inventory]
status: draft
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Reservation Reallocation Authority

- **Decision:** Open. Release or reallocation of another order's reserved quantity is a separate, audited action requiring a reason and an explicit outcome for the affected order (substitute stock, block for replanning, or reduce or cancel). Who may approve it is undecided until planning-manager and inventory-custodian responsibilities are clear. Whether a planning manager must approve work order revisions that affect other orders is also open.
- **Original decisions:** 11, 13, 18
- **Date:** 2026-09-29
- **Rationale:** High-impact cross-order change; the demo avoids it.
- **Affects:** [[Reservation]], [[Replacement Request]]
- **Revisit when:** implementing high-impact correction or reallocation flows.
