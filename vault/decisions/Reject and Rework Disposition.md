---
type: decision
subsystem: [production,inventory]
status: draft
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Reject and Rework Disposition

- **Decision:** Open. Where downstream rejects, reworkable items and usable leftovers go, and whether rejects can re-enter a route. Rework is modeled as a separate disposition with its own route; WIP rework is deferred. The first happy path only needs classified scrap strips.
- **Original decisions:** 3
- **Date:** 2026-09-29
- **Rationale:** Not needed for the first demo.
- **Affects:** [[Leftover Disposition]], [[Damage Case]]
- **Revisit when:** before a broader exception or rework release.
