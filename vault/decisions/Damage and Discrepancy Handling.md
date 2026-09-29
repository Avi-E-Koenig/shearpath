---
type: decision
subsystem: [inventory]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Damage and Discrepancy Handling

- **Decision:** An inventory controller investigates transfer discrepancies and records auditable adjustments; confirmed partial arrival can be processed meanwhile. Reported damage is held immediately; the undamaged remainder continues; the controller determines disposition later.
- **Original decisions:** 14, 15
- **Date:** 2026-09-29
- **Rationale:** Keep the floor moving without hiding problems.
- **Affects:** [[Two-Sided Transfer]], [[Damage Case]], [[Inventory Correction]]
- **Revisit when:** thresholds are set ([[Inventory Loss Approval Thresholds]]).
