# Solver packaging spike

Spike for [issue #26](https://github.com/Avi-E-Koenig/shearpath/issues/26): can PackingSolver's guillotine solver run as a separate process in a small container, called from TypeScript, on the release A demo instance? This code is throwaway; the findings feed the open decisions on hosting ([Initial Technical Stack](<../../vault/decisions/Initial Technical Stack.md>)) and on a [live solver versus a precomputed layout](<../../vault/decisions/Live Solver Versus Precomputed Layout.md>).

## Run it

```shell
docker build -t shearpath-solver-spike spikes/solver-packaging   # ~5 min, 2 compile jobs
node spikes/solver-packaging/run-solver.mts                       # Node 24 runs TypeScript directly
```

### PackingSolver version

The Dockerfile pins PackingSolver to commit `43e3071`, and every result here is tied to it. [`benchmarks/public/fetch.sh`](../../benchmarks/public/fetch.sh) pins the same commit for the benchmark data. The image records its commit in a label.

```shell
# Which commit does an image hold?
docker inspect -f '{{ index .Config.Labels "packingsolver.commit" }}' shearpath-solver-spike

# Try another commit under its own tag, so the pinned image stays
docker build --build-arg PACKINGSOLVER_COMMIT=<sha> -t shearpath-solver-spike:<short-sha> spikes/solver-packaging
SOLVER_IMAGE=shearpath-solver-spike:<short-sha> node spikes/solver-packaging/run-solver.mts
node spikes/solver-packaging/stress/stress.mts --image shearpath-solver-spike:<short-sha> --set 3nhr --run try-<short-sha> --sample 100 --limit 120
```

To adopt a new commit, change the default in the Dockerfile and `COMMIT` in `fetch.sh` together. Then rebuild, rerun the benchmarks and the real cases, and compare with [the recorded results](stress/results/summary.md) before switching. The build needs the commit to still exist upstream, so for production keep a fork or a saved image.

`run-solver.mts` writes the demo instance as CSV and runs the solver in `docker run` with a solver time limit, a memory cap (`SOLVER_MEMORY`, default `64m`) and a process timeout that also kills the container. It then parses the certificate and checks the layout independently: every piece is an ordered item at its ordered size (either orientation), fits the sheet and overlaps nothing; every ordered item is present; no more sheets are used than reserved. That covers [ADR 0005](../../docs/adr/0005-solver-behind-validated-adapter.md)'s check except the guillotine-cut rule (see *Not done here*).

## Results (local, 1 October 2026)

Measured on WSL2 with Docker Desktop (12 CPUs, 10 GB VM), PackingSolver at commit `43e3071`.

| Question | Result |
|---|---|
| Does it build in a container? | Yes. Multi-stage Debian trixie build, about 5 minutes with no cache. |
| Image size | 129 MB (`debian:trixie-slim` plus one stripped binary) |
| Runtime libraries | Only libstdc++, libm, libgcc_s and libc. No LAPACK, no solver libraries. |
| Build memory | About 1 GB at peak with 2 compile jobs (drop in available memory) |
| Solve time, demo instance | About 450 ms wall clock per call, including container start; the solver finds the optimum well inside its 5 s limit |
| Solver memory | Passes with `SOLVER_MEMORY=16m` (memory and swap capped) |
| Deterministic? | Yes: five runs gave the identical layout |
| Independent check | Passes: 8 panels, 6 blanks, 2 sheets, no overlaps |

## Stress test on public benchmarks (step 4, 3 October 2026)

`stress/` runs PackingSolver's own public rectangle benchmarks, fetched at the pinned commit, through the same container. It validates every layout independently and measures the gap to each instance's published best known value. Full write-up: [stress/results/summary.md](stress/results/summary.md).

```shell
benchmarks/public/fetch.sh
node spikes/solver-packaging/stress/stress.mts --set 3nhr --run demo --sample 20 --limit 300 --early 60,1
```

| Set | Instances | At best known | Mean gap | Not solved | Time vs a fixed 300 s |
|---|---|---|---|---|---|
| One sheet size, three-stage (`3nhr`) | 500 | 474 (95%), the rest one sheet over | 0.29% | 0 | 22% |
| Several sheet sizes, two-stage (`cintra2008`) | 12 | 3 within 0.005%, none worse than 0.14% | 0.05% | 0 | 31% |

Both rows use the quiet-period stop (W = 60 s, k = 1, 300 s cap) at 5 in parallel. With a fixed 300 s, one mixed-size instance (`gcut3d`) beat its published best known value by 0.16%, still above the published lower bound. Forced timeouts and out-of-memory kills left no containers behind and kept the best layout found.

## Real cases (step 5, 3 October 2026)

[`benchmarks/real-cases/`](../../benchmarks/real-cases/README.md) holds 20 anonymized real jobs from one plant: sizes and quantities only, new ids, picked evenly across job size. It compares them with the plans the plant made with Smart2DCutting (Rasterweq's commercial panel optimizer), on the same demand and sheet sizes. Constraints the original runs may have used (grain, trims, offcut reuse, operator edits) are unknown and not modelled. Details: [benchmarks/real-cases/README.md](../../benchmarks/real-cases/README.md).

| | Jobs | Matched or beat the original plan | Area vs the original plans |
|---|---|---|---|
| Published sample | 20 | 20 (8 less, 12 equal) | **−2.6%** |
| Full private run, complete jobs | 1,394 | 1,393 | **−4.3%** |
| Full private run, partly placed jobs (held to what was placed) | 253 | 251 | **−4.5%** |

## Findings

1. **Bound the build's parallelism.** A bare `cmake --build --parallel` runs unlimited `make` jobs. On 1 October that exhausted the 10 GB WSL2 VM (Docker Desktop shares it) and took WSL down. The Dockerfile now takes `ARG BUILD_JOBS=2`. Any CI or host build must set a job limit too.
2. **Build without CLP; select HiGHS at run time.** The default build links prebuilt CLP archives that need LAPACK, and configure fails without it. With `-DPACKINGSOLVER_USE_CLP=OFF` the solver still defaults to CLP and fails with `no linear programming solver found` unless called with `--linear-programming-solver highs`.
3. **Certificate format gotcha.** Each sheet's root node (depth `CUT` = 0) carries the *sheet* type in `TYPE`; parts are deeper nodes with `TYPE >= 0`. The real adapter needs a fixture test for this.
4. **The solver's layout differs from the scenario's.** The [two-order scenario](<../../vault/concepts/Two-Order Guillotine Scenario.md>) cuts both sheets the same way: 4 panels, 3 blanks and one 100 × 500 scrap strip each. The solver instead fills sheet 1 with 6 panels and puts 2 panels, 6 blanks and one 1000 × 100 strip on sheet 2. Both are valid and have the same scrap area, but the solver's version has one scrap strip instead of two and two different sheets instead of one repeated layout, so the balance table changes. Decided in [ADR 0009](../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md): the scenario adopts the solver's layout as the pinned one.
5. **Hosting needs.** Hosting needs to run a container and start a child process. Serverless functions without container support won't fit; any container host will. The whole stack runs in Docker, and the host is deferred ([ADR 0008](../../docs/adr/0008-docker-everywhere-host-deferred.md)). Solves run as child processes in solver worker containers fed by a PostgreSQL queue ([ADR 0010](../../docs/adr/0010-solver-workers-with-postgres-queue.md)), so the stack needs no Docker socket. Default to **1 GiB memory** per solve, 2 GiB for unlimited stages or long background runs, and run no more solves at once than physical cores (finding 6 below and [E6](stress/results/summary.md#e6-peak-memory)). Requests can override these.

## Solver behaviour to design the adapter around

General properties of PackingSolver's guillotine solver (`variable-sized-bin-packing`), found while stress-testing it beyond the demo instance. They are about the solver, not about any particular data set.

1. **Let the solver choose the first cut direction.** By default every first-stage cut is vertical. `--first-stage-orientation any` lets it choose per sheet. That can only find the same or less waste, and some instances fit on fewer sheets only with the other direction.
2. **Default to three-stage cuts, with unlimited stages as a fallback.** A few instances fit on fewer sheets only with more than three stages, so retry those with `--number-of-stages-unlimited`. Unlimited stages is not a better default: at the same time limit it finds less, and it uses more memory.
3. **On hard instances, the solver runs until its time limit.** On easy instances with one sheet size, it often proves optimality and stops by itself (389 of 500 public `3nhr` instances). With several sheet sizes, its lower bound rarely meets the best solution, so it runs the full limit. Most instances reach their final layout early: on the public mixed-size set, the median last improvement came at 55 s of 300 s. A few improve late, as late as 274 s.
4. **Stop on a quiet period instead of a fixed limit.** The solver rewrites the certificate on every improvement, so stopping it keeps the best layout found. Stop once nothing better has appeared for `max(W, k × time of the last improvement)`, with a generous hard cap. Replaying the public benchmarks' improvement timelines gives **W = 60 s, k = 1**: on all 512 instances, it costs nothing on the one-sheet-size set and 0.005% of total cost on the mixed-size set, for 22–31% of the solver time. W does nearly all the work, and a larger k mostly adds time. What it gives up is the rare improvement that comes after more than 60 s of nothing. **By job size:** small and medium jobs never improved after 60 s on the public sets, so use W = 30 s / cap 120 s for jobs of ≤ 5 expected sheets, and the tuned W = 60 s / cap 300 s up to 50. Large mixed-size jobs did improve late, but only after 185–266 s with no improvement, which a longer quiet window misses (W = 180 s recovered 0.06 of about 1 sheet-equivalent). So large jobs get a **minimum run time** of about 300 s before the quiet stop, with a 900 s cap: about 3× the time for about 1 sheet-equivalent across 12 jobs. Make it a setting, since it pays only when material is costly. Details: [E5](stress/results/summary.md#e5-scaling-the-stop-with-job-size).
5. **Allow minutes to the first layout.** With many distinct item sizes and several sheet sizes, the first complete layout can take minutes. A short fixed limit then returns no layout at all, which is a timeout, not an infeasible instance. The hard cap must allow for it; the quiet-period rule keeps that cheap for everyone else.
6. **Memory grows with search time, not instance size.** Peak memory was 45 MiB median on 300 s mixed-size benchmark runs (2,751 items peaked at 43 MiB). The highest peaks came from small jobs that kept searching through the quiet window: 180 MiB for a 20-item benchmark instance and 358 MiB for a 17-part real job. Longer fixed runs on real jobs went past 512 MiB, and unlimited stages past 1 GiB. Quiet-period stopping keeps most runs small. Give the container 1 GiB, and keep the best layout if a run is killed for memory (finding 9).
7. **Run at most one solver per physical core, and expect contention anyway.** Each run is single-threaded and its limit is wall-clock time. On the public benchmarks (6 cores, 12 threads), 10 solvers at once reached their first layout about 2× later than one alone. Even 6 solvers, one per core, were about 1.9× slower. There is no visible CPU or memory spike on the host. The slowdown costs quality only when the limit is close to what an instance needs: with 60 s to spare, the mixed-size set lost 0.001%. So keep the hard cap generous, and treat solvers per physical core as a ceiling, not a target.
8. **The sheet-size mix can be suboptimal.** With several sheet sizes, the solver sometimes picks a worse combination of sheet counts even for easy instances. Re-solving with fixed counts near its own choice, restricted to mixes with less total area, can recover a better layout.
9. **A killed run keeps its layout.** A timeout, out-of-memory kill or quiet-period stop leaves the last certificate on disk. If it passes the independent check, the adapter should return it as the best layout found, with the reason the run ended, not discard it. Forced kills on the public benchmarks left no containers behind.

## Not done here

- Guillotine-cut validation (needs the cut tree, not just placements).
- A quiet-period window that scales with instance size, for the case where an instant but crude first layout gets only the fixed W.
- Step 5 of the issue: real-life cases. Optional now that step 4 covers quality on public data.
- Step 6 of the issue: deploying to candidate hosts. That needs accounts, so it waits for the hosting shortlist.
