---
type: concept
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Cutting Profile

A reusable, versioned set of machine constraints: allowed rotations, cut thickness (kerf), edge trims, stage count, first-cut orientation, and minimum spacing. Profiles can be named, scoped to compatible stations and retired.

## Rules
- To change constraints for a job, duplicate a profile and edit the copy. Editing a profile that a solver job already used creates a new revision.
- A job selects and snapshots a profile revision; later edits can't change a released layout. No untracked per-job overrides.
- The demo uses an explicitly simplified profile: zero trim, zero kerf, axis-aligned cuts. It is not a claim about real machine tolerances ([[Dimension Units and Precision]]).

## Related
- [[Solver Adapter]]
- [[Layout Candidate]]
