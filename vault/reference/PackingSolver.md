---
type: reference
subsystem: [planning]
status: draft
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# PackingSolver

[fontanf/packingsolver](https://github.com/fontanf/packingsolver): an MIT-licensed C++ packing and cutting solver. Facts below are as described in the intake docs, not yet checked against the repository.

- Documented modes include rectangular guillotine cutting (`rectangleguillotine`), unconstrained rectangle packing, irregular polygon packing, and a one-dimensional solver.
- Command-line use: input files and a time limit in, a solution certificate out.
- The guillotine mode documents cut thickness, stages, orientation, trims, defects, and objectives including bin packing with leftovers.
- Its README documents no interactive manual layout editor; editing would be an app feature.
- Packaging and running the native binary on the chosen host must be verified before implementation.
- Don't claim a generated arrangement is machine-ready without real manufacturing constraints and a human release step.

## Related
- [[Solver Adapter]]
- [[Solver Integration]]
- [[Live Solver Versus Precomputed Layout]]
