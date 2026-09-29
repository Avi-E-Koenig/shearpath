---
type: decision
subsystem: [production]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Production Correction Policy

- **Decision:** Corrections are append-only; dependent stock is never deleted or silently reversed. Operators self-correct while station work is open and output has no downstream dependency; after station completion or downstream movement (whichever is first), approval by the dedicated approve-production-correction role is required. Approval shows before and after plus conflicts; conflict-free compensating entries post atomically after revalidation. The first prototype auto-handles only simple quantity corrections; complex cases route to manual resolution.
- **Original decisions:** 8, 45, 46, 47, 48, 49
- **Date:** 2026-09-29
- **Rationale:** History stays trustworthy; the first executable scope stays small.
- **Affects:** [[Production Report Correction]]
- **Revisit when:** automatic resolution of downstream conflicts is in scope.
