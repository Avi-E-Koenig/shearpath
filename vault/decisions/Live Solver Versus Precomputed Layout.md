---
type: decision
subsystem: [planning]
status: accepted
release: A
sources: ["[[First Demo PRD]]", "[[Technical Specification]]", "[[Original Draft PRD]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Live Solver Versus Precomputed Layout

- **Decision:** Accepted in [ADR 0009](../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md) (2026-10-03). The scripted demo shows a precomputed, validated layout, labeled as such, with an optional live re-solve in the background. The pinned layout is the solver's own result, so the [[Two-Order Guillotine Scenario]] now has 1 scrap strip. The original question: In release A, is [[PackingSolver]] invoked live through the [[Solver Adapter]], or is a precomputed, independently validated candidate shown through the same interface (labeled as such in the UI)? A precomputed candidate would not support a claim of live optimization.
- **Date:** 2026-09-29
- **Rationale:** Packaging and running a native binary in the hosting environment is unverified.
- **Affects:** [[Release Slices]], [[Solver Integration]]
- **Revisit when:** the spike's hosting step (issue #26) shows whether the planned host runs the container. The earlier trigger, a certificate for the two-order example, is met.

## Evidence so far ([[Solver Packaging Spike]])
- The guillotine solver runs as a separate process in a small container. On the two-order example it finds a valid layout in about half a second, including container start.
- Its layout differs from the scenario's hand layout: one scrap strip instead of two, and two different sheets instead of one repeated. The same scrap area changes the balance table, so release A either pins the scenario layout or adopts the solver's.
- Quality is not the obstacle. On PackingSolver's public benchmarks, it matched the published best known value on 95% of 500 one-sheet-size instances. On mixed-size instances it came within 0.05% on average.
- Repeated runs on the demo instance gave the identical layout, so a pinned, precomputed candidate is reproducible.
- Real-sized jobs vary from milliseconds to minutes. A live call needs the [[Quiet-Period Stop]], a background job and a host that allows a long-running child process.
- Leaning: show a precomputed, independently validated candidate for the scripted demo, labeled as such. Offer an optional "re-solve" that runs live as a background job.

## Conflicts
- [[Original Draft PRD]] (decision 51) and [[First Demo PRD]] state that the app generates candidate layouts live in the first demo; [[Technical Specification]] treats live inclusion in release A as open until the spike passes. Unresolved.
