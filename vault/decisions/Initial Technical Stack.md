---
type: decision
status: draft
release: A
sources: ["[[Technical Specification]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Initial Technical Stack

- **Decision:** Proposed. TypeScript backend with a transactional relational database (PostgreSQL as a sensible default, not required), versioned JSON endpoints, and a Vue 3 + TypeScript frontend with responsive operator and supervisor views. Updates via server-sent events or short polling, whichever is simplest and reliable on the chosen host. External order transport, solver, label provider and future notification channels sit behind typed boundaries. Never connect the public demo to a real factory system.
- **Still open for engineering:** deployment and runtime, database constraints and isolation level, reset and session isolation, exact schemas, API transport, UI update transport, and solver packaging. Record each in an engineering decision record.
- **Date:** 2026-09-29
- **Rationale:** A familiar, transactional stack fits ledger and idempotency needs.
- **Affects:** [[Solver Adapter]], [[Demo Experience]]
- **Revisit when:** choosing hosting.
