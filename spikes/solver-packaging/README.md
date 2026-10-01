# Solver packaging spike

Spike for [issue #26](https://github.com/Avi-E-Koenig/shearpath/issues/26): can PackingSolver's guillotine solver run as a separate process in a small container, called from TypeScript, on the release A demo instance? This code is throwaway; the findings feed the open decisions on hosting ([Initial Technical Stack](<../../vault/decisions/Initial Technical Stack.md>)) and on a [live solver versus a precomputed layout](<../../vault/decisions/Live Solver Versus Precomputed Layout.md>).

## Run it

```shell
docker build -t shearpath-solver-spike spikes/solver-packaging   # ~5 min, 2 compile jobs
node spikes/solver-packaging/run-solver.mts                       # Node 24 runs TypeScript directly
```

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

## Findings

1. **Bound the build's parallelism.** A bare `cmake --build --parallel` runs unlimited `make` jobs. On 1 October that exhausted the 10 GB WSL2 VM (Docker Desktop shares it) and took WSL down. The Dockerfile now takes `ARG BUILD_JOBS=2`. Any CI or host build must set a job limit too.
2. **Build without CLP; select HiGHS at run time.** The default build links prebuilt CLP archives that need LAPACK, and configure fails without it. With `-DPACKINGSOLVER_USE_CLP=OFF` the solver still defaults to CLP and fails with `no linear programming solver found` unless called with `--linear-programming-solver highs`.
3. **Certificate format gotcha.** Each sheet's root node (depth `CUT` = 0) carries the *sheet* type in `TYPE`; parts are deeper nodes with `TYPE >= 0`. The real adapter needs a fixture test for this.
4. **The solver's layout differs from the scenario's.** The [two-order scenario](<../../vault/concepts/Two-Order Guillotine Scenario.md>) cuts both sheets the same way: 4 panels, 3 blanks and one 100 × 500 scrap strip each. The solver instead fills sheet 1 with 6 panels and puts 2 panels, 6 blanks and one 1000 × 100 strip on sheet 2. Both are valid and have the same scrap area, but the solver's version has one scrap strip instead of two and two different sheets instead of one repeated layout, so the balance table changes. Release A either pins the scenario's layout (precomputed, validated through the same adapter) or adopts the solver's and updates the scenario.
5. **Hosting needs.** Hosting needs to run a container and start a child process. Memory and CPU at run time are trivial. Serverless functions without container support won't fit; any container host will.

## Not done here

- Guillotine-cut validation (needs the cut tree, not just placements).
- Step 4 of the issue: deploying to candidate hosts. That needs accounts, so it waits for the hosting shortlist.
