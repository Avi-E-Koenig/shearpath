# Benchmarks

Cutting-layout data used to measure the solver. It lives here, outside the throwaway [packaging spike](../spikes/solver-packaging/README.md), so it can become regression fixtures for the real solver adapter.

| Folder | What | In git? |
|---|---|---|
| [`public/`](public/fetch.sh) | PackingSolver's own public rectangle benchmarks, with published best known values | No. `public/fetch.sh` downloads them at the pinned commit. |
| [`real-cases/`](real-cases/README.md) | 20 anonymized real jobs from one plant, plus the sheet area its original plans used | Yes: sizes and quantities only |

The stress runner reads both:

```shell
benchmarks/public/fetch.sh
node spikes/solver-packaging/stress/stress.mts --set 3nhr --run demo --sample 20 --limit 300 --early 60,1
node spikes/solver-packaging/stress/stress.mts --set real --run demo --limit 300 --early 60,1
```

Results and findings: [stress-test summary](../spikes/solver-packaging/stress/results/summary.md), and in the vault [Real-Case Benchmark](<../vault/reference/Real-Case Benchmark.md>) and [PackingSolver](<../vault/reference/PackingSolver.md>).

Real data here must stay untraceable: generic values only (sizes, quantities, m², new ids), no names, dates or source-system identifiers.
