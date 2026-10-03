---
type: concept
subsystem: [planning]
status: draft
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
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

## Running the solver (from the packaging spike)
- Settings: either first-cut direction, three-stage cuts, area-as-cost objective. If a three-stage run can't place everything on a reasonable number of sheets, retry once with unlimited stages.
- Stopping: a [[Quiet-Period Stop]] (W = 60 s, k = 1, tuned on public benchmarks) with a generous hard cap, instead of a fixed short limit. Scale it with job size: a shorter window for small jobs, and a minimum run time for large ones, whose rare late gains come after minutes with no improvement (see the note).
- A killed run (timeout, out of memory, quiet-period stop) keeps its last certificate. If it passes validation, return it as the best layout found, with the reason the run ended. Only "no valid layout" is a failure.
- Report "no layout before the cap" as a timeout, distinct from "infeasible". Report an out-of-memory kill with no layout as its own retryable outcome. A container that can't start at all is an infrastructure error.
- Treat one solver per physical core as a ceiling, not a target: even then each run is slower than alone (about 1.9× at 6 on 6 cores), and the time limit is wall-clock time. Leave memory headroom above a short run's footprint.
- Check every killed path leaves no container behind; name containers so a kill can target them.
- Offer each sheet type only in the number of copies the demand could use, so a long list of sheet or remnant types can't exhaust memory.
- With several sheet sizes, optionally try fixed sheet-count mixes near the solver's own choice, and keep a result only if its total area is lower.

## Related
- [[Cutting Profile]]
- [[Solver Integration]]
- [[PackingSolver]]
- [[Quiet-Period Stop]]
