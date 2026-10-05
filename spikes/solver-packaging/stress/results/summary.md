# Stress test on public benchmarks (issue #26, step 4)

All data here is PackingSolver's public rectangle benchmarks at commit `43e3071`, fetched by [`benchmarks/public/fetch.sh`](../../../../benchmarks/public/fetch.sh). Gaps are measured against each set's published best known solution value. Raw results (`*.jsonl`) are git-ignored; this file and the `*-summary.txt` files are the record.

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

Every instance with W = 60 s, k = 1, a 300 s cap, 5 in parallel.

**`3nhr`, all 500:**

| At best known | Better | One sheet over | More | Mean gap | Max gap | Not solved | Interrupted |
|---|---|---|---|---|---|---|---|
| 474 (94.8%) | 0 | 26 | 0 | 0.29% | 12.5% (one sheet on a small instance) | 0 | 0 |

- Of the 500, 389 ended on their own (proven or the solver's own stop) and 111 by the quiet period.
- Solver time was 7,516 s, against about 33,986 s if every instance that didn't prove itself early ran the full 300 s: **22%**.
- On the 100 instances shared with E1 (120 s fixed), the results are identical: none better and none worse.

**`vsbpp`, all 12:**

| At best known | Better | Worse | Mean gap | Max gap | Not solved | Interrupted |
|---|---|---|---|---|---|---|
| 3 (within 0.005%) | 0 | 9 | 0.05% | 0.14% | 0 | 0 |

- All 12 ended by the quiet period, after 67–161 s.
- Solver time was 1,100 s against 3,600 s at a fixed 300 s: **31%**.
- Against E1's fixed 300 s on the same instances, total cost is +0.005%: 8 identical and 4 slightly worse. The largest loss is `gcut3d`, which loses its 0.16% improvement on the published value: E1 found it at 233 s, after the quiet period here had already ended the run.

**Verdict on W = 60 s, k = 1:** on the one-sheet-size set it costs nothing for 22% of the time. On the hard variable-sized set it costs 0.005% of total cost for 31% of the time. The price is giving up rare late improvements that come after more than 60 s of nothing.

## E3: contention

The same 20 `3nhr` instances (ones that use their full time in E1), fixed 60 s, at 1, 6 and 10 solvers in parallel.

| Parallel | Sheets used | At best known | First layout (median / max) | Last improvement (median / max) |
|---|---|---|---|---|
| 1 | 338 | 17 | 0.036 s / 0.10 s | 0.041 s / 0.53 s |
| 6 | 338 | 17 | 0.070 s / 0.13 s | 0.077 s / 0.85 s |
| 10 | 338 | 17 | 0.085 s / 0.27 s | 0.140 s / 1.11 s |

The results are identical, because these instances settle in under a second and so finish well inside 60 s at any speed. The time to get there grows with parallelism: ×1.9 at 6 (one per physical core) and ×3.4 at 10. On instances that need long searches, the same slowdown eats into the time limit (E3b).

## E3b: contention on hard instances

10 `vsbpp` instances (`gcut1d`–`gcut10d`), fixed 60 s, one at a time against 10 at once.

| Parallel | Mean gap | First layout (median) | Last improvement (median) | Solved |
|---|---|---|---|---|
| 1 | 0.052% | 0.91 s | 15.2 s | 10 |
| 10 | 0.053% | 1.80 s | 24.8 s | 10 |

- Every instance reached its first layout later at 10 in parallel, typically **1.5–2× later**, for example `gcut4d` at 4.2 s against 7.6 s.
- With 60 s to spare this barely shows in the result: total cost is +0.001%, with 2 instances slightly worse and 8 the same.

**Contention overall (E3 + E3b):** running more solvers than physical cores slows each solver by about 2× on this machine, and at 6 solvers (one per core) it is already about 1.9× slower than alone (shared caches, turbo limits). The slowdown costs quality only when the time limit is close to the time an instance needs. A generous cap with a [quiet-period stop](#tuning-the-quiet-period-stop) absorbs it. A tight fixed limit doesn't.

## E4: kill paths

One `vsbpp` instance (`gcut3d`), with each failure forced:

| Case | Outcome | Layout | Container left |
|---|---|---|---|
| Safety-net kill at 5 s (solver limit 120 s) | solved, interrupted by timeout | kept: best so far, +0.47% | no |
| Out of memory (12 MB cap) | solved, interrupted by OOM | kept: +0.11% | no |
| Container cannot start (8 MB cap) | error | none | no |
| Quiet-period stop (W = 3 s, k = 0) | solved | kept: +0.47% | no |

A killed or crashed run keeps its last certificate when the certificate passes the independent check, and the result records why the run ended. Before this change, a timeout discarded valid work.

## E5: scaling the stop with job size

**Question:** the quiet-period stop is tuned to minimize *relative* loss, but the same relative gain is far more material on a large job. Should large jobs get more time?

**Late gains by size.** These are E1 timelines, grouped by expected sheets (total item area ÷ largest sheet area), counting what each instance gained after its first 60 s:

| Size (expected sheets) | Instances | Improved after 60 s | Total gained after 60 s |
|---|---|---|---|
| Small (≤ 5) | 38 | 0 | 0 |
| Medium (6–46) | 62 | 0 | 0 |
| Large (113–682) | 12 | 5 | about 1 sheet-equivalent (0.82 of it on `gcut3d`) |

- The one late improvement on a medium job (`Class_03.2bp_80_1`, 17 → 16 sheets) came at 51 s, inside a 60 s window. No small job had a quiet gap over 30 s before improving.
- Caveat: size and problem type are tangled here. All the large instances are the mixed-size set, and all the small and medium ones have one sheet size.

**Large jobs: a longer window or a minimum run time?** This is the 12 large instances with W = 180 s, k = 1 and a 900 s cap (E5), against E2 (W = 60 s) and E1 (fixed 300 s):

| Rule | Total cost vs E2 | Solver time | Gain over E2 |
|---|---|---|---|
| W = 60 s (E2) | — | 1,100 s | — |
| W = 180 s (E5) | −0.001% | 2,668 s | 0.06 sheet-equivalent (`gcut5d` only) |
| Fixed 300 s (E1) | about −0.005% | 3,610 s | about 1 sheet-equivalent |

The late gains came after **185–266 s with no improvement** (`gcut3d` at 233 s, `gcut5d` at 196 s, `gcut2d` at 242 s, `gcut10d` at 274 s). A longer quiet window stops just before them. Only a minimum run time catches them.

**Conclusion:**

| Size | Rule |
|---|---|
| Small (≤ 5 expected sheets) | quiet stop, W = 30 s, k = 1, cap 120 s |
| Medium (6–50) | quiet stop, W = 60 s, k = 1, cap 300 s |
| Large (> 50) | run at least 300 s, then quiet stop W = 60 s, k = 1, cap 900 s |

For large jobs this costs about 3× the solver time (about 4 extra minutes per job here) for about 1 sheet-equivalent across 12 jobs. Whether that pays depends on material price, so the minimum should be a setting.

## E6: peak memory

Peak container memory per run, sampled once a second from `docker stats`. Runs that finish in under a second aren't sampled.

| Runs | Sampled | Median | p90 | Max |
|---|---|---|---|---|
| `vsbpp` all 12, fixed 300 s (up to 2,751 items) | 12 | 45 MiB | 49 MiB | 60 MiB |
| `3nhr` sample of 39, quiet stop W = 60 s | 9 | 39 MiB | 85 MiB | 180 MiB |
| Real-case sample of 20 ([`benchmarks/real-cases`](../../../../benchmarks/real-cases/README.md)), quiet stop W = 60 s | 11 | 50 MiB | 157 MiB | **358 MiB** |

- Memory grows with **search time** more than with instance size. The highest peaks came from small instances (20 items, 17 parts) that kept searching through the 60 s quiet window. The 2,751-item instance peaked at 43 MiB.
- Earlier, longer runs on similar real jobs exceeded 512 MiB at a fixed 300 s, and above 1 GiB with unlimited stages.

**Proposed defaults per solve** (as child-process limits in the solver worker, [ADR 0008](../../../../docs/adr/0008-docker-everywhere-host-deferred.md)):

| Setting | Default | Why |
|---|---|---|
| Memory | **1 GiB** | About 3× the largest peak seen with the quiet stop. A run that hits the limit keeps its best layout (E4). |
| Memory for unlimited stages or long background runs | 2 GiB | Unlimited stages exceeded 1 GiB on one real job. |
| CPU | 1 | The solver is single-threaded. |
| Solves at once per host | ≤ physical cores | E3: about 2× slower per solve above that, and about 1.9× already at one per core. |
