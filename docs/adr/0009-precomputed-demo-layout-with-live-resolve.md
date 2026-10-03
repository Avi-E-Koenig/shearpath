---
status: accepted
---
# Release A shows a precomputed, validated layout, with an optional live re-solve

The scripted release A demo shows a layout that was computed ahead of time by PackingSolver and validated through the same adapter as a live result ([ADR 0005](0005-solver-behind-validated-adapter.md)). The UI labels it as precomputed. A planner can ask for a live re-solve, which runs in the background with a quiet-period stop and offers the new layout when it is ready. We chose this over a live-only solve because the demo must be repeatable and quick, while real solves take from under a second to several minutes.

## Evidence

From the [packaging spike](../../spikes/solver-packaging/README.md):

- **Packaging and reproducibility.** The solver runs in a small container, and repeated runs on the demo instance give the identical layout, so a pinned candidate is reproducible.
- **Quality isn't the obstacle.** On PackingSolver's public benchmarks it matched the published best known value on 95% of 500 one-sheet-size instances, with a 0.05% mean gap on mixed sizes. On real jobs it used 2.6–4.5% less sheet area than the original plans.
- **Run time is the obstacle.** Jobs range from under a second to minutes. Large mixed-size jobs can take minutes just to reach a first layout, and the best stopping rule waits 60 s with no improvement.
- **The demo layout.** The solver's layout for the two-order scenario differs from the earlier hand layout: same scrap area, but one scrap strip instead of two.

## Considered options

- **Live solve only.** Proves live optimization, but makes the walkthrough wait and depend on host load. A slow or failed solve would break the demo.
- **Precomputed only.** Simplest, but can't show the solver working, and a precomputed layout alone doesn't support a claim of live optimization.

## Consequences

- The pinned layout passes the same independent validation and is labeled precomputed in the UI.
- Live re-solves use the size-scaled quiet-period stop and the container defaults in [ADR 0008](0008-self-hosted-solver-containers.md).
- The two-order scenario adopts the solver's layout as the pinned one: sheet 1 holds 6 panels; sheet 2 holds 2 panels, 6 blanks and one 1000 × 100 scrap strip. The balance table records 1 scrap strip, not 2. The demo then shows the solver's real output, not a hand-drawn stand-in.
