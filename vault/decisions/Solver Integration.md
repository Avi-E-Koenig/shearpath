---
type: decision
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Solver Integration

- **Decision:** The app generates candidate layouts through a PackingSolver-style native integration; the planner reviews and releases one. First mode is guillotine-compatible rectangular cutting (`rectangleguillotine`); laser nesting is later. The planner may rerun with changed inputs; manual placement editing with cut-tree validation is later, because PackingSolver provides solving and output, not an editor.
- **Original decisions:** 51, 52, 58, 59
- **Date:** 2026-09-29
- **Rationale:** Demo items are rectangular; generation inside the app avoids external attachments.
- **Affects:** [[Solver Adapter]], [[Layout Candidate]], [[PackingSolver]]
- **Revisit when:** laser nesting or manual editing is scheduled. Live invocation in release A is open: [[Live Solver Versus Precomputed Layout]].
