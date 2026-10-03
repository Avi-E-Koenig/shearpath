# Stress test on public benchmarks (issue #26, step 4)

All data here is PackingSolver's public rectangle benchmarks at commit `43e3071`, fetched by `../fetch-benchmarks.sh`. Gaps are measured against each set's published best known solution value. Raw results (`*.jsonl`) are git-ignored; this file and the `*-summary.txt` files are the record.

Machine: WSL2 on a 6-core / 12-thread laptop CPU, Docker Desktop, 10 GB VM. Each solver runs in its own container with 1 CPU and 512 MB memory unless stated otherwise.

## Sets

| Set | Instances | Variant | Value |
|---|---|---|---|
| `3nhr` (berkey1987, martello1998) | 500 | one sheet size, three-stage non-exact cuts, rotation (`--predefined 3NHR`) | number of sheets |
| `vsbpp` (cintra2008) | 12 | several sheet sizes with costs, two-stage, rotation (`--predefined 2NHR`) | total sheet cost |

Both are run as upstream's `run_benchmarks.py` runs them, with `--bin-infinite-copies`.

## E1: quality and improvement timelines

Fixed limits with every improvement recorded: a 100-instance sample of `3nhr` at 120 s and all 12 `vsbpp` at 300 s, 5 in parallel.

| Set | At best known | Better | Worse | Mean gap | Max gap | Ended before the limit | Last improvement (median / p90 / max) |
|---|---|---|---|---|---|---|---|
| `3nhr` | 97 / 100 | 0 | 3 | 0.14% | 5.26% (one sheet) | 78 | 0.04 s / 0.31 s / 51 s |
| `vsbpp` | 0 / 12 | 2 | 10 | 0.02% | 0.11% | 0 | 55 s / 242 s / 274 s |

`gcut3d` came in 0.16% under its published best known value, still above the published lower bound. It is a feasible improvement on the 2008–2012 literature value. The independent check covers sizes, bounds, overlaps and counts; the two-stage structure itself is the solver's own feasibility guarantee.

## Tuning the quiet-period stop

Stop once nothing better has appeared for `max(W, k × time of the last improvement)`. E1's timelines were replayed for W in 5–60 s and k in 0–4 (`e1-summary.txt`).

- On `3nhr`, one instance improved by a whole sheet after 51 s of nothing. Only W = 60 s keeps it. That costs 52% of the full time, mostly on instances that run their whole limit without improving after the first second.
- On `vsbpp`, four instances make small late improvements after long quiet gaps. No W up to 60 s catches them. W = 60 s, k = 1 loses 0.03% on average for 29% of the time.
- k adds little on these sets. k = 4 nearly doubles the time on `vsbpp` without reducing the loss.

**Chosen: W = 60 s, k = 1**, with a hard cap well above the expected time to a first layout.

## E2: all instances with the tuned stop

_Running. Results to follow._

## E3: contention

The same 20 `3nhr` instances (ones that use their full time in E1), fixed 60 s, at 1, 6 and 10 solvers in parallel.

| Parallel | Sheets used | At best known | First layout (median / max) | Last improvement (median / max) |
|---|---|---|---|---|
| 1 | 338 | 17 | 0.036 s / 0.10 s | 0.041 s / 0.53 s |
| 6 | 338 | 17 | 0.070 s / 0.13 s | 0.077 s / 0.85 s |
| 10 | 338 | 17 | 0.085 s / 0.27 s | 0.140 s / 1.11 s |

The results are identical, because these instances settle in under a second and so finish well inside 60 s at any speed. The time to get there grows with parallelism: ×1.9 at 6 (one per physical core) and ×3.4 at 10. On instances that need long searches, the same slowdown eats into the time limit (E3b).

## E3b: contention on hard instances

_Queued after E2: 10 `vsbpp` instances, fixed 60 s, one at a time against 10 at once._

## E4: kill paths

One `vsbpp` instance (`gcut3d`), with each failure forced:

| Case | Outcome | Layout | Container left |
|---|---|---|---|
| Safety-net kill at 5 s (solver limit 120 s) | solved, interrupted by timeout | kept: best so far, +0.47% | no |
| Out of memory (12 MB cap) | solved, interrupted by OOM | kept: +0.11% | no |
| Container cannot start (8 MB cap) | error | none | no |
| Quiet-period stop (W = 3 s, k = 0) | solved | kept: +0.47% | no |

A killed or crashed run keeps its last certificate when the certificate passes the independent check, and the result records why the run ended. Before this change, a timeout discarded valid work.
