# Production Operations — Technical Specification

**Status:** Proposed architecture, not a frozen implementation contract · 29 September 2026  
**Source:** [Original draft](../production-operations-prototype-prd.md), especially sections 5–8

## System boundaries

The first implementation can use a TypeScript backend with a transactional relational database and a Vue 3/TypeScript frontend. PostgreSQL is a sensible demo default, but the product decision does not require that specific database. Separate external order transport, solver execution, label provider, and future notification channels behind typed boundaries. Do not connect the public demo to a real factory system.

| Boundary | Input | Authoritative output | Failure behavior |
| --- | --- | --- | --- |
| Order import | JSON/CSV or HTTP source payload and revision | Validated canonical order/item revisions plus source mapping | Reject invalid records with field errors; do not guess data or create plan-ready items |
| Solver | Demand, source sheet/remnant, profile snapshot, time limit | Candidate geometry and certificate, then locally validated proposal | Timeout/failure leaves stock and released plan untouched |
| Label service | Internal entity ID, label purpose/template, idempotency key | Provider label alias and status associated with canonical ID | Persist pending/failed request and incident; physical fact remains recorded |
| Event processor | Versioned domain event from committed outbox | Idempotent notification intents and tasks | Retry without repeating business movement |
| Delivery channel | Notification intent | Channel receipt/status | Chosen later; adapter failure does not undo business transaction |

## Transaction and stock model

Use stable opaque IDs and typed references. The ledger is append-only; each business transaction records movement lines under one transaction ID. A transfer dispatch posts equal-and-opposite warehouse/transit lines; receipt posts transit/station lines. Production consumption posts station-input deduction once, distinct output and scrap/remnant records, source-to-output links, and an event in the same commit. Store unit and decimal precision explicitly. A projected stock-position table may accelerate reads, but it must be reconcilable from ledger entries. Apply row/version checks and uniqueness constraints to prevent negative stock or duplicate effects under concurrency.

Reservations are claims, not movements. Pinned claims bind to a lot; flexible claims bind to a nonoverlapping exact-specification pool, then to lot lines at issue. A transaction must verify that existing pinned and flexible claims remain satisfiable. Avoid the conceptual `lot_id_or_pool_id` field from the original entity table; use typed references with enforceable constraints.

## Identity, schema and evolution

- Preserve internal identities through relabeling, location changes, route advancement, split and consolidation. Keep source-system IDs and external label IDs in mapping tables.
- Use explicit input/output lines for a run that can involve multiple lots and multiple order lines. Parent contribution links make mixed-source lineage honest about its resolution.
- A counted group has quantity N and no guaranteed loose-piece identity. An individually labeled unit has quantity one and a stable ID. Container identity is optional.
- Released plan/layout/profile/item revisions are immutable snapshots. Old work points to the version actually executed.
- Version public API and domain events. Add fields without changing old meanings; use migrations/upcasters for readable history. Null/unknown semantics are explicit.
- The original draft's entity table is conceptual. Refine polymorphic references, reservation constraints, and task versus delivery records before writing migrations.

## Event and task processing

Write a versioned domain event to a durable outbox with the business transaction. The event envelope carries event ID/type/schema version, aggregate ID/version, actor, occurred/recorded time, correlation ID, and typed entity references. An at-least-once processor idempotently evaluates an active, versioned policy; deduplicate by event/rule-version/recipient/action. Store notification intent and action task separately from the event and from channel delivery state. Core event facts cannot be edited by a maintainer. A derived rule uses a validated condition vocabulary, with draft/preview/activate/retire lifecycle.

The task transition table should cover open, claimed, released, takeover requested/accepted/declined/withdrawn, resolved and dismissed. Record append-only activity with actor and old/new owner/state. Claims and takeovers use conditional update/version checks; the business endpoint rechecks current claim ownership and domain state in the same transaction as its effects. A role may view all tasks without permission to act. Automatic claim expiry is outside the current phase.

## Solver integration

The intended first mode is PackingSolver's rectangular guillotine problem through a bounded native process. Keep a versioned adapter: canonical input snapshot → solver input → certificate/placements → independent validation → candidate → planner release. A cutting profile includes rotation, trim, kerf, stages and cut orientation. The concrete sample uses an explicitly simplified zero-trim/zero-kerf profile. Validate bounds, overlap, output counts, and guillotine cut feasibility before release. Persist solver version, settings, source demand and candidate revision. The planner can change settings and regenerate; an interactive drag editor is later work.

**Implementation spike:** Verify the binary can be packaged and run in the planned development/hosting environment, and verify a certificate for the two-order example. Until that passes, treat live solver inclusion in release A as an open release choice. A precomputed, independently validated example is a possible private-slice fallback, labeled as such in the UI; it would not satisfy a claim of live optimization.

## Contract outlines to define before coding

1. Canonical order import command and validation errors, including explicit dimension units and source revisions.
2. Raw receipt, reservation, issue, dispatch/receipt, production report, group transfer, and task claim commands with idempotency keys and version preconditions.
3. Movement types, event envelope/version, event-to-task rule schema, and query projections for stock, order progress, event timeline and inbox.
4. Label request/result and scan-alias mapping, using a fictional adapter for the public demo and a durable pending state.
5. Published state-machine transition/error codes. Unknown states never imply successful dispatch or processing.

## Verification gates

| Gate | Example |
| --- | --- |
| Conservation | 10 received, 2 issued and consumed, 8 remain; output geometry matches two sheets; scrap count typed separately |
| Two-sided transfer | Concurrent/retried dispatch and receipt cause one movement per side; before receipt, station cannot process |
| Mixed output | One run links both orders to the same raw lot without deducting it twice |
| Role and claim | Two competing task claims yield one owner; former owner cannot act after accepted takeover |
| Failure isolation | Label or notification failure leaves committed stock facts intact, with a visible retryable incident |
| Projection | Manager figures reconcile with ledger and accepted production reports after replay/rebuild |
| Evolution | Older import, movement and event fixtures remain readable after an additive schema revision |

## Decisions still required by engineering

Choose deployment/runtime, database constraints and isolation level, reset/session isolation, exact schemas, API transport, UI update transport, and the precise solver packaging strategy. Document these in an engineering decision record rather than presenting them as already approved product requirements.
