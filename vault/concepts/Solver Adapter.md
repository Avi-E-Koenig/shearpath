---
type: concept
subsystem: [planning]
status: draft
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Solver Adapter

A versioned boundary around the layout solver ([[PackingSolver]]) that turns demand into candidate cutting layouts.

Pipeline: canonical input snapshot → solver input → bounded native process with time limit → certificate/placements → **independent validation** → [[Layout Candidate]] → planner release.

## Rules
- The solver proposes geometry. It never reserves or consumes stock.
- A timeout or failure leaves stock and work orders untouched and shows a retryable result.
- Validation before release: sheet bounds, overlap, kerf and trim, allowed rotations, complete demand, output counts within allocations, and guillotine cut-tree feasibility. A non-overlapping arrangement that can't be cut as a guillotine pattern is rejected with an explanation.
- Persist solver version, settings, exact input snapshot, candidates, planner choice and released revision, for repeatability.
- A changed item dimension or demand makes existing candidates stale; so does a source becoming unavailable before reservation.
- The solver may use pinned lots, an allowed subset, or all eligible free stock, but never held, damaged, unplaced-remnant or another order's reserved quantity.
- Whether release A invokes the live solver is open: [[Live Solver Versus Precomputed Layout]].

## Related
- [[Cutting Profile]]
- [[Solver Integration]]
