---
type: concept
subsystem: [planning]
status: accepted
release: A
sources: ["[[Solver Packaging Spike]]"]
updated: 2026-10-04
---
# Solver Version Pin

[[PackingSolver]] is built from one exact upstream commit, never from "latest". Every result we publish or depend on (the demo layout, the public benchmarks, the [[Real-Case Benchmark]]) is tied to that version, and a new upstream commit can change layouts, speed or memory.

## Where the pin lives
- **Solver build:** `spikes/solver-packaging/Dockerfile`, `ARG PACKINGSOLVER_COMMIT` (currently `43e3071`). The image records it in the label `packingsolver.commit`.
- **Benchmark data:** `benchmarks/public/fetch.sh`, `COMMIT`. It must match the solver build.

## Trying another commit
Build it under its own image tag, so the pinned image stays:
`docker build --build-arg PACKINGSOLVER_COMMIT=<sha> -t shearpath-solver-spike:<short-sha> spikes/solver-packaging`.

Then run against it:
- the demo caller: `SOLVER_IMAGE=<tag>`
- the stress runner: `--image <tag>`

## Adopting a new commit
1. Change the commit in the Dockerfile and in `fetch.sh` together.
2. Rebuild, rerun the public benchmarks and the real cases, and compare with the recorded results: quality, run time, peak memory.
3. Switch only if nothing got worse. Record the new commit with the results.

## Rules
- The [[Solver Adapter]] persists the solver version with every candidate, as part of its input snapshot, so any layout can be traced to the exact solver that made it. The image label supplies the commit.
- The build needs the commit to still exist upstream. Before production, keep a fork or a saved image so a rewrite or removal upstream can't break builds.

## Related
- [[PackingSolver]]
- [[Solver Adapter]]
- [[Real-Case Benchmark]]
- [[Solver Packaging Spike]]
