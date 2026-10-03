# Real cases

Created for issue #26, step 5. How does PackingSolver do on real production jobs? We compared it with the cut plans a real plant made with **Smart2DCutting**, Rasterweq's commercial panel-cutting optimizer.

## The sample

`sample/` holds 20 real jobs from one plant's cut plans. They were picked evenly across job size (1 to 1,200 parts), not by result. Each job has a new id (`J01`–`J20`) and contains only:

- `Jnn_items.csv`: part sizes in mm and quantities
- `Jnn_bins.csv`: the sheet sizes on offer, with cost equal to area
- `index.csv`: the sheet area and sheet count the original plan used

There are no names, dates, order numbers or any other identifiers. Jobs whose recorded plan didn't match the ordered part sizes were left out, and repeated jobs appear once.

Run it:

```shell
node spikes/solver-packaging/stress/stress.mts --set real --run mine --limit 300 --early 60,1
```

The runner is spike code. When the real solver adapter exists, these jobs become its regression fixtures: a change must not use more area than the results below.

The settings are three-stage guillotine cuts, either first-cut direction, rotation allowed, and the `variable-sized-bin-packing` objective with cost equal to area. The quiet-period stop is W = 60 s, k = 1, with a 300 s cap.

## How to read the comparison

This compares plans **on the same demand and sheet sizes**, measured in sheet area. The original runs may have used constraints we don't know and didn't model: grain direction, edge trims, offcut reuse, operator edits. So this is a comparison of the plans as given, not a verdict on either product.

## Sample results

| Job | Parts | Distinct sizes | Sheet sizes offered | Original plan, m² (sheets) | PackingSolver, m² (sheets) | Difference | Time | Peak memory |
|---|---|---|---|---|---|---|---|---|
| J01 | 1 | 1 | 1 | 4.00 (1) | 4.00 (1) | 0.0% | 1 s | — |
| J02 | 1 | 1 | 1 | 7.50 (1) | 7.50 (1) | 0.0% | 1 s | — |
| J03 | 1 | 1 | 1 | 5.55 (1) | 5.55 (1) | 0.0% | 1 s | — |
| J04 | 2 | 2 | 1 | 3.00 (1) | 3.00 (1) | 0.0% | 1 s | — |
| J05 | 3 | 3 | 2 | 18.50 (3) | 18.00 (3) | −2.7% | 61 s | 157 MiB |
| J06 | 4 | 4 | 1 | 5.25 (1) | 5.25 (1) | 0.0% | 1 s | — |
| J07 | 6 | 5 | 1 | 6.25 (1) | 6.25 (1) | 0.0% | 1 s | — |
| J08 | 8 | 8 | 3 | 20.50 (5) | 20.50 (5) | 0.0% | 61 s | 75 MiB |
| J09 | 10 | 9 | 2 | 24.00 (5) | 24.00 (5) | 0.0% | 61 s | 73 MiB |
| J10 | 13 | 13 | 2 | 21.75 (3) | 21.00 (3) | −3.4% | 61 s | 28 MiB |
| J11 | 17 | 13 | 2 | 9.75 (2) | 9.75 (2) | 0.0% | 61 s | 358 MiB |
| J12 | 23 | 8 | 1 | 24.00 (4) | 24.00 (4) | 0.0% | 1 s | — |
| J13 | 29 | 10 | 3 | 66.88 (13) | 58.50 (9) | −12.5% | 61 s | 49 MiB |
| J14 | 36 | 34 | 2 | 155.78 (35) | 155.78 (35) | 0.0% | 62 s | 79 MiB |
| J15 | 46 | 42 | 4 | 75.00 (15) | 72.50 (15) | −3.3% | 73 s | 22 MiB |
| J16 | 60 | 1 | 1 | 3.00 (1) | 3.00 (1) | 0.0% | 1 s | — |
| J17 | 81 | 26 | 7 | 239.68 (41) | 237.22 (41) | −1.0% | 62 s | 50 MiB |
| J18 | 108 | 48 | 5 | 204.83 (37) | 199.14 (37) | −2.8% | 70 s | 20 MiB |
| J19 | 171 | 69 | 8 | 282.08 (53) | 274.87 (55) | −2.6% | 85 s | 21 MiB |
| J20 | 1200 | 4 | 1 | 30.00 (8) | 26.25 (7) | −12.5% | 2 s | — |

**Totals:** 1,207.3 m² down to 1,176.1 m² (**−2.6%**). 8 jobs used less area, 12 the same, none more, and all 20 produced a valid layout. "—" means the run finished in under a second, before memory was sampled.

- J19 uses two more sheets but less area: it picks smaller sheet sizes where they fit. Material is measured as area, not sheet count.
- Most small jobs have only one sensible layout, so equal is expected there. The savings come from jobs with several part sizes or several sheet sizes.

## Full run (summary only)

The same method ran privately on the plant's complete set of cut plans. Only aggregates are published:

| Set | Jobs | Matched or beat the original plan | Area vs the original plans |
|---|---|---|---|
| Complete jobs (the plan placed exactly the ordered parts), duplicates removed | 1,394 | 1,393 | **−4.3%** |
| Jobs the original plan placed only partly, held to what it placed | 253 | 251 | **−4.5%** |

What it took to get there:

- **First-cut direction.** PackingSolver's default makes every first cut vertical. Some jobs fit on fewer sheets only with the other direction, so `--first-stage-orientation any` is required.
- **Stages.** A few jobs need more than three cutting stages. Retrying with unlimited stages recovers them.
- **CPU contention.** Running more solvers than physical cores made jobs with many part sizes miss a short time limit entirely, with no layout returned.
- **Time to the first layout.** Jobs with many part sizes and several sheet sizes can need one to four minutes before the first complete layout. With a generous cap, those jobs saved the most material: 2–12%.
- **Sheet-size mix.** The solver sometimes picks a worse combination of sheet counts. Re-solving with fixed counts near its own choice recovered it.
- **Source data.** Some recorded plans needed care: quantities recorded per sheet in some layouts and per layout in others, and plans whose parts didn't match the ordered sizes. Two of the largest apparent losses were export mistakes, not solver problems. Check an instance against its source before trusting a loss.

Remaining misses:

- **Complete jobs:** one job where the original plan stays 2.3% better.
- **Partial jobs:** two misses.
  - One picked a worse sheet mix (+20%). A fixed-mix re-solve should fix it, but hasn't been run.
  - One ran out of memory at once, with 16+ offcut-like sheet sizes each offered many times. Offering each sheet size only in the quantity the job could use avoids this.
