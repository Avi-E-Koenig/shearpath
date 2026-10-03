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
W, k and the cap are set by replaying improvement timelines: run fixed long limits, record when each improvement arrived, then pick the smallest window that keeps nearly all the gains.

The public-benchmark stress test (issue #26, step 4) chose **W = 60 s, k = 1**. On all 512 instances of PackingSolver's one-sheet-size and mixed-size sets, it cost nothing on the first set and 0.005% of total cost on the second, using 22–31% of the time a fixed 300 s would. W does nearly all the work; a larger k mostly adds time. What the rule gives up is the rare improvement that comes after more than 60 s of nothing.

## Scaling with job size (proposed)
The tuned W and k minimize *relative* loss, but what matters is the *absolute* material saved. The same 0.03% is nothing on a 2-sheet job and about a tenth of a sheet on a 300-sheet job. Large mixed-size jobs are also where late improvements cluster, and they take longer to reach a first layout. So give big jobs more time and small jobs less.

Size is known before solving: expected sheets = total part area ÷ largest sheet area.

| Job size (expected sheets) | W | k | Hard cap |
|---|---|---|---|
| Small (≤ 5) | 30 s | 1 | 120 s |
| Medium (6–50) | 60 s | 1 | 300 s |
| Large (> 50) | 180 s | 1 | 900 s |

Principle: keep searching while expected material saved × material price is worth more than solver time plus the planner's wait. The tiers stand in for that until material prices exist. Status: proposed. The tier limits and windows still need checking against how late-improvement size varies with instance size.

## Known weakness
A near-instant but crude first layout gets only the fixed W window. If very large instances show this, scale W with instance size, or don't start the clock until the layout is plausible.

## When a run is killed
A timeout, out-of-memory kill or quiet-period stop all leave the last certificate on disk. If it passes the independent check, return it as the best layout found, with the reason the run ended.

## Related
- [[Solver Adapter]]
- [[PackingSolver]]
- [[Live Solver Versus Precomputed Layout]]
