---
type: decision
status: draft
release: A
sources: ["[[Technical Specification]]", "[[Original Draft PRD]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Initial Technical Stack

- **Decision:** Proposed. TypeScript backend with a transactional relational database (PostgreSQL as a sensible default, not required), versioned JSON endpoints, and a Vue 3 + TypeScript frontend with responsive operator and supervisor views. Live updates over WebSockets, fed by the outbox ([ADR 0013](../../docs/adr/0013-websocket-live-updates.md)); the user chose them over server-sent events to allow later two-way features such as chat. External order transport, solver, label provider and future notification channels sit behind typed boundaries. Never connect the public demo to a real factory system.
- **Still open for engineering:** deployment and runtime, database constraints and isolation level, reset and session isolation, exact schemas, API transport, UI update transport, and solver packaging. Record each in an engineering decision record.
- **Solver hosting needs** ([[Solver Packaging Spike]]): a host that runs a container and can start a child process. Serverless functions without container support won't fit. Allow long-running jobs (minutes), one solver per physical core, and memory headroom. Run-time CPU and memory for small jobs are trivial.
- **Hosting (2026-10-04, user):** deferred as long as possible. Everything runs in Docker under one Compose file and stays host-agnostic; a host is chosen, with a migration plan, only when the project goes commercial ([ADR 0008](../../docs/adr/0008-docker-everywhere-host-deferred.md)). Solves run in solver worker containers fed by a PostgreSQL job queue, in parallel and scalable by replicas ([ADR 0010](../../docs/adr/0010-solver-workers-with-postgres-queue.md)). This supersedes the 2026-10-03 self-hosted-VM direction.
- **Settled in the release A HLD (2026-10-04):** ADRs 0010–0016 and [architecture.md](../../docs/architecture.md). Still open: authentication for prod, data-access and migration tooling, and the reverse proxy.
- **Date:** 2026-09-29
- **Rationale:** A familiar, transactional stack fits ledger and idempotency needs.
- **Affects:** [[Solver Adapter]], [[Demo Experience]]
- **Revisit when:** choosing hosting.
