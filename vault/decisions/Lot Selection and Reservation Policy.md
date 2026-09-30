---
type: decision
subsystem: [planning,inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Lot Selection and Reservation Policy

- **Decision:** Work orders support open eligible, exclude reserved, and pinned lot selection; the chosen lot is always recorded at issue. Reserved quantity is unavailable to other orders under every mode. The planner decides when to reserve (before or after release); an unreserved plan can't start. Pinned and flexible exact-spec claims both hold real capacity. Lines split into work orders by unit quantity, each reserved separately, and work orders of one line may use different layouts and lots.
- **Original decisions:** 10, 11, 13, 31, 32
- **Date:** 2026-09-29
- **Rationale:** A reservation gate plus exact source recording prevents apparent stock conflicts between planner and warehouse.
- **Affects:** [[Reservation]], [[Lot Selection Policy]], [[Work Order]]
- **Revisit when:** substitution between specifications is needed. Authority to release another order's claim is open: [[Reservation Reallocation Authority]].
