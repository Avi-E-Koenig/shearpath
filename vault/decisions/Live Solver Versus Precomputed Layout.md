---
type: decision
subsystem: [planning]
status: draft
release: A
sources: ["[[First Demo PRD]]", "[[Technical Specification]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Live Solver Versus Precomputed Layout

- **Decision:** Open. In release A, is [[PackingSolver]] invoked live through the [[Solver Adapter]], or is a precomputed, independently validated candidate shown through the same interface (labeled as such in the UI)? A precomputed candidate would not support a claim of live optimization.
- **Date:** 2026-09-29
- **Rationale:** Packaging and running a native binary in the hosting environment is unverified.
- **Affects:** [[Release Slices]], [[Solver Integration]]
- **Revisit when:** after a spike verifies the binary runs in the planned environment and produces a certificate for the two-order example.

## Conflicts
- [[Original Draft PRD]] (decision 51) and [[First Demo PRD]] state that the app generates candidate layouts live in the first demo; [[Technical Specification]] treats live inclusion in release A as open until the spike passes. Unresolved.
