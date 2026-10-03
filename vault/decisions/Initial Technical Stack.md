---
type: decision
status: draft
release: A
sources: ["[[Technical Specification]]", "[[Original Draft PRD]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Initial Technical Stack

- **Decision:** Proposed. TypeScript backend with a transactional relational database (PostgreSQL as a sensible default, not required), versioned JSON endpoints, and a Vue 3 + TypeScript frontend with responsive operator and supervisor views. Updates via server-sent events or short polling, whichever is simplest and reliable on the chosen host. External order transport, solver, label provider and future notification channels sit behind typed boundaries. Never connect the public demo to a real factory system.
- **Still open for engineering:** deployment and runtime, database constraints and isolation level, reset and session isolation, exact schemas, API transport, UI update transport, and solver packaging. Record each in an engineering decision record.
- **Solver hosting needs** ([[Solver Packaging Spike]]): a host that runs a container and can start a child process. Serverless functions without container support won't fit. Allow long-running jobs (minutes), one solver per physical core, and memory headroom. Run-time CPU and memory for small jobs are trivial.
- **Hosting direction (2026-10-03, user):** self-host on a Linux VM running Docker until the project is more established. The solver container is started on demand with configurable memory and CPU. Managed hosts (Fly.io, Railway, Render) are deferred, not ruled out. Proposed in [ADR 0008](../../docs/adr/0008-self-hosted-solver-containers.md); the VM deployment check (issue #26, step 6) is on hold.
- **Date:** 2026-09-29
- **Rationale:** A familiar, transactional stack fits ledger and idempotency needs.
- **Affects:** [[Solver Adapter]], [[Demo Experience]]
- **Revisit when:** choosing hosting.
