---
type: reference
subsystem: [planning]
status: accepted
sources: ["[[Solver Packaging Spike]]"]
updated: 2026-10-04
---
# Real-Case Benchmark

How [[PackingSolver]] did on real production jobs, compared with the plans a real plant made with Smart2DCutting (Rasterweq's commercial panel-cutting optimizer). The data is in `benchmarks/real-cases/`: 20 anonymized jobs, with sizes, quantities and the original plans' sheet area only.

## How to read it
- The comparison is **on the same demand and sheet sizes, measured in sheet area**. The original runs may have used constraints we don't know and didn't model: grain direction, edge trims, offcut reuse, operator edits. So it compares the plans as given; it isn't a verdict on either product.
- The 20 jobs were picked evenly across job size (1 to 1,200 parts), not by result. Jobs whose recorded plan didn't match the ordered part sizes were left out, and repeated jobs appear once.

## Results
| Set | Jobs | Matched or beat the original plan | Area vs the original plans |
|---|---|---|---|
| Published sample | 20 | 20 (8 less, 12 equal) | −2.6% |
| Full private run, complete jobs | 1,394 | 1,393 | −4.3% |
| Full private run, partly placed jobs, held to what was placed | 253 | 251 | −4.5% |

- The savings come from jobs with several part sizes or several sheet sizes. Most small jobs have only one sensible layout.
- The biggest single savings were 12.5% (13 sheets down to 9; 8 down to 7).
- Using more but smaller sheets can still mean less material, which is why material is measured as area ([[Layout Optimization Objective]]).

## What made the difference
- Either first-cut direction ([[Cutting Profile]]), and an unlimited-stages fallback for the rare job that needs it.
- Enough time: jobs with many part sizes and several sheet sizes can need minutes to reach a first layout, and they saved the most. See [[Quiet-Period Stop]].
- No more solvers at once than physical cores. Under contention, short limits returned no layout at all.
- A fixed sheet-count re-solve when the solver picked a worse sheet mix.
- Careful source data. Two of the largest apparent losses were export mistakes, so check an instance against its source before trusting a loss.

## Use
When the [[Solver Adapter]] is built, these jobs become regression fixtures: a change must not use more area than the recorded results.

## Related
- [[PackingSolver]]
- [[Solver Adapter]]
- [[Quiet-Period Stop]]
- [[Solver Packaging Spike]]
