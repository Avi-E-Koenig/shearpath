---
type: source
status: accepted
updated: 2026-10-03
---
# Solver Packaging Spike

- **Original:** [spikes/solver-packaging/README.md](../../spikes/solver-packaging/README.md), [stress/results/summary.md](../../spikes/solver-packaging/stress/results/summary.md) and [benchmarks/real-cases/README.md](../../benchmarks/real-cases/README.md) on branch `chore/solver-packaging-spike`, for [issue #26](https://github.com/Avi-E-Koenig/shearpath/issues/26)
- **Ingested:** 2026-10-03
- **Summary:** Can PackingSolver's guillotine solver run as a separate process in a small container, called from TypeScript? Yes. The spike covers the build, the demo-instance results and packaging gotchas.
- **Step 4:** a stress test on PackingSolver's public benchmarks (500 one-sheet-size and 12 mixed-size instances). It covers:
  - quality: 95% of instances at the best known value, and a 0.05% mean gap on the mixed-size set
  - tuning of the quiet-period stop: W = 60 s, k = 1, for 22–31% of the time a fixed limit takes
  - contention: about 2× slower above the core count
  - kill paths: no leftover containers, and the best layout kept.
- **Step 5:** 20 anonymized real jobs (`benchmarks/real-cases/`, see [[Real-Case Benchmark]]), compared with the plans the plant made with Smart2DCutting, a commercial panel optimizer, on the same demand and sheet sizes. Results: −2.6% area on the published sample, −4.3% on the full private run of complete jobs, and −4.5% on partly placed jobs. Peak memory up to 358 MiB, so the container default is 1 GiB.
- **Still open:** deploying to the chosen host (step 6; direction: a self-hosted Linux VM with Docker), and guillotine cut-tree validation in the adapter.

## Derived notes
- [[PackingSolver]]
- [[Real-Case Benchmark]]
- [[Quiet-Period Stop]]
- [[Solver Adapter]]
- [[Cutting Profile]]
- [[Live Solver Versus Precomputed Layout]]
- [[Initial Technical Stack]]
- [[Layout Optimization Objective]]
- [[Dimension Units and Precision]]
- [[Risks and Assumptions]]
