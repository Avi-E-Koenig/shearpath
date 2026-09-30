---
type: decision
subsystem: [inventory,planning]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Replacement Material Flow

- **Decision:** The operator may request replacement immediately. The warehouse first identifies physically usable candidate lots; the planner then chooses the source, possibly across multiple lots with a transfer each. Final allocation rechecks availability atomically. Replacing a pinned lot requires a work order revision; neither party may draw another order's reserved stock.
- **Original decisions:** 16, 18, 19, 20
- **Date:** 2026-09-29
- **Rationale:** Decisions differ by responsibility, not by access to facts.
- **Affects:** [[Replacement Request]]
- **Revisit when:** planning-manager approval is defined ([[Reservation Reallocation Authority]]).
