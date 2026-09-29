---
type: concept
subsystem: [ordering]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Order Approval

The approve-order role reviews technically valid imports in a minimal internal queue and accepts or rejects the whole order or selected lines, with a short note.

## Rules
- Only accepted item revisions become plannable demand.
- Mixed decisions give a **partially accepted** order; pending and rejected lines stay out of material demand and cutting jobs.
- Clarifications happen by phone or email outside the app; the note may reference that contact, but the app sends nothing upstream.
- Technical import errors show in upload/API responses; review decisions show in the app and through status lookup.

## Related
- [[Order Import]]
- [[Functional Role]]
