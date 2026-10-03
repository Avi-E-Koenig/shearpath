---
type: concept
subsystem: [planning]
status: draft
release: A
sources: ["[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Quiet-Period Stop

How the [[Solver Adapter]] decides when to stop [[PackingSolver]]. A fixed time limit wastes time on easy instances and starves hard ones. Instead, the adapter watches the solver's log and stops it once improvement has gone quiet.

## Rule
- Once a layout exists, stop when nothing better has appeared for `max(W, k × t_last)`. Here `t_last` is the solve time of the last improvement: a late improvement earns a longer wait.
- No layout yet: the quiet clock doesn't start. The run continues until a generous hard cap, because large mixed-size instances can need minutes to reach a first layout.
- The solver stopping on its own (proven optimum or its own limit) ends the run normally.
- Stopping keeps the best layout, because the solver rewrites its certificate on every improvement. Stop only during a quiet period, never mid-write.

## Tuning
W, k and the cap are set by replaying improvement timelines: run fixed long limits, record when each improvement arrived, then pick the smallest window that keeps nearly all the gains. For Shearpath this is part of the public-benchmark stress test (issue #26, step 4).

## Known weakness
A near-instant but crude first layout gets only the fixed W window. If very large instances show this, scale W with instance size, or don't start the clock until the layout is plausible.

## Related
- [[Solver Adapter]]
- [[PackingSolver]]
- [[Live Solver Versus Precomputed Layout]]
