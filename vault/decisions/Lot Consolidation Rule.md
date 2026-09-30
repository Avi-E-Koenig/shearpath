---
type: decision
subsystem: [inventory]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Lot Consolidation Rule

- **Decision:** An warehouse may combine quantities from several source lots into one new lot, recording each parent contribution. Only free, compatible quantities qualify at first; reserved material needs explicit migration rules. Compatibility defaults to an exact specification match (grade, dimensions, thickness, unit, quality status).
- **Original decisions:** 21, 22
- **Date:** 2026-09-29
- **Rationale:** No implicit substitution; lineage stays honest.
- **Affects:** [[Lot Split and Consolidation]]
- **Revisit when:** a conversion or substitution rule is needed.
