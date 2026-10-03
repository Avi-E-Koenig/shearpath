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
- Persist solver version, settings, exact input snapshot, candidates, planner choice and released revision, for repeatability. The version is the pinned PackingSolver commit ([[Solver Version Pin]]).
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

## Requester options (design requirement)
Whoever requests a solve can override the run settings per request. The data-backed values are only defaults:
- **Time budget:** hard cap, plus a minimum run time before any early stop. Default: by job size (see [[Quiet-Period Stop]]).
- **Stop method:** `auto` (size-scaled quiet period, the default), `quiet` with an explicit W and k, or `fixed` (run to the cap).
- **Mode:** `interactive` returns the first good result quickly, then keeps improving in the background and offers the better layout. `background` runs the full budget with no one waiting, which is where large-job minimums pay off.
- **Search extras:** whether to fall back to unlimited stages, and whether to try fixed sheet-count mixes.
- **Value hint:** an optional material price or priority, so `auto` can lengthen the budget when the expected saving is worth the wait.
- **Resources:** each solve runs as a child process in a solver worker container, with its own limits. Workers claim jobs from a PostgreSQL queue (`SKIP LOCKED`, with leases for crash recovery), run several solves at once, and scale out by adding replicas ([ADR 0010](../../docs/adr/0010-solver-workers-with-postgres-queue.md)). Optional flags set its memory and time budget. Defaults: **1 GiB** per solve, 2 GiB for unlimited stages or long background runs, and no more solves at once than physical cores. Peak memory grows with search time; the highest measured with the quiet stop was 358 MiB.

Every request records the settings it actually used, as part of the persisted input snapshot. Cut constraints (stages, first-cut direction, kerf, trims) still come from the [[Cutting Profile]], not from per-request overrides.

## Related
- [[Cutting Profile]]
- [[Solver Integration]]
- [[PackingSolver]]
- [[Quiet-Period Stop]]
