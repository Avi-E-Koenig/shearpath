---
type: decision
subsystem: [planning]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Cutting Profile Versioning

- **Decision:** Guillotine constraints live in reusable, versioned cutting profiles selected by the planner; solver jobs and released layouts snapshot the revision. Job-specific changes duplicate and edit a profile; edits create a new revision once used. No untracked overrides.
- **Original decisions:** 53, 54
- **Date:** 2026-09-29
- **Rationale:** Released layouts must stay reproducible.
- **Affects:** [[Cutting Profile]]
- **Revisit when:** realistic trim and kerf profiles are needed.
