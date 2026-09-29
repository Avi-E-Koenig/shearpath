---
type: decision
subsystem: [events]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Task Claims and Handoff

- **Decision:** An eligible role holder must atomically claim a task before acting; claim ownership and business-state validation both guard against duplicate action. The claimant may release a task or request a named takeover; ownership changes only on acceptance. Everyone signed in sees task activity; a read-only `view all tasks` role gives global discovery. No automatic expiry or forced release of stale claims in this phase.
- **Original decisions:** 84, 85, 86, 87, 88
- **Date:** 2026-09-29
- **Rationale:** Accountable, visible ownership of exceptions.
- **Affects:** [[Task]], [[Task Handoff]]
- **Revisit when:** after the claim, release and takeover flow has been demonstrated, decide stale-claim recovery.
