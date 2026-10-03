---
type: reference
subsystem: [planning]
status: draft
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-04
---
# PackingSolver

[fontanf/packingsolver](https://github.com/fontanf/packingsolver): an MIT-licensed C++ packing and cutting solver. The first list is as described in the intake docs. The packaging spike has since checked the guillotine solver hands-on (see Verified).

- Documented modes include rectangular guillotine cutting (`rectangleguillotine`), unconstrained rectangle packing, irregular polygon packing, and a one-dimensional solver.
- Command-line use: input files and a time limit in, a solution certificate out.
- The guillotine mode documents cut thickness, stages, orientation, trims, defects, and objectives including bin packing with leftovers.
- Its README documents no interactive manual layout editor; editing would be an app feature.
- Don't claim a generated arrangement is machine-ready without real manufacturing constraints and a human release step.

## Verified in the packaging spike
All findings are for commit `43e3071`, which Shearpath pins ([[Solver Version Pin]]).

- **Packaging:** builds in a multi-stage Debian container into a small image whose runtime needs only the C/C++ standard libraries. Bound the build's parallelism: an unbounded parallel build exhausted a 10 GB WSL VM.
- **LP solver:** build without CLP (`-DPACKINGSOLVER_USE_CLP=OFF`) and pass `--linear-programming-solver highs` at run time, or it fails with "no linear programming solver found".
- **Certificate:** each sheet's root node (depth 0) carries the sheet type in `TYPE`; parts are deeper nodes with `TYPE >= 0`.
- **Objective:** `variable-sized-bin-packing` with each sheet's cost set to its area minimises raw material when sheet sizes differ.
- **First-cut direction:** first-stage cuts are vertical by default. `--first-stage-orientation any` lets the solver choose per sheet. That can only find the same or less waste.
- **Stages:** three-stage is the sensible default. `--number-of-stages-unlimited` rescues the rare instance that needs more, but finds less in the same time and uses more memory.
- **Benchmarks:** the repository ships its own public instance sets with published best known values (`data/rectangle/*.csv`, for example `data_bin_packing_3nhr.csv` and `data_variable_sized_bin_packing_2nhr_cintra2008.csv`). `benchmarks/public/fetch.sh` fetches them at the pinned commit, and `spikes/solver-packaging/stress/` runs them and runs them the way upstream's `scripts/run_benchmarks.py` does.
- **Quality on public benchmarks:** with the [[Quiet-Period Stop]], it matched the published best known value on 95% of 500 one-sheet-size instances (the rest were one sheet over). On 12 mixed-size instances its mean gap was 0.05%. With a fixed 300 s it improved one published best known value.
- **Anytime search:** easy one-sheet-size instances often prove optimal and stop by themselves. With several sheet sizes, the lower bound rarely closes and it runs to its limit, though most instances reach their final layout early. The certificate is rewritten on every improvement, which makes a [[Quiet-Period Stop]] safe.
- **Time to first layout:** with many distinct item sizes and several sheet sizes, the first complete layout can take minutes. A short limit then returns nothing at all, which is a timeout, not infeasibility.
- **Memory:** usage grows with run time. Very many sheet types, each offered in many copies, can exhaust memory within seconds.
- **Concurrency:** a run is single-threaded and wall-clock limited. On a 6-core / 12-thread machine, 10 solvers reached their first layout about 2× later than one alone, and even 6 were about 1.9× slower, with no visible host spike. That costs quality only when the limit is tight, so keep the cap generous.
- **Sheet mix:** with several sheet sizes it sometimes picks a worse combination of sheet counts. Re-solving with fixed counts near its own choice, kept only if the total area is lower, can recover a better layout.

## Related
- [[Solver Adapter]]
- [[Solver Integration]]
- [[Live Solver Versus Precomputed Layout]]
- [[Quiet-Period Stop]]
- [[Solver Packaging Spike]]
- [[Real-Case Benchmark]]
- [[Solver Version Pin]]
