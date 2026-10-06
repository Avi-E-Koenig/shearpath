---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]", "[[NestJS Discovery Spike]]"]
updated: 2026-10-06
---
# Contract Evolution

New fields, station types, routes, rules and integrations should normally arrive without changing the meaning of existing records. Breaking changes are explicit, versioned and tested.

## Rules
- Internal IDs are opaque, stable and never reused. Source-system IDs and label IDs live in mapping tables.
- Released work orders, layouts, profiles, item revisions and solver inputs are immutable snapshots; actual work points to the revision executed.
- Ledger entries and reports are append-only; corrections compensate.
- Use explicit foreign keys, typed units, recorded decimal precision, and separate fields for observed, planned, estimated and derived values. No overloaded fields such as `lot_id_or_pool_id`; no lifecycle state in free text. Null and unknown have documented meanings.
- Core stock, geometry, allocation and lineage stay typed and queryable; genuinely variable attributes may use validated namespaced extensions.
- **API:** versioned (`/api/v1`) with explicit schemas, error codes, pagination, idempotency and unit conventions. Additive changes only within a version; breaking changes get a new version and a migration window. Clients tolerate unknown optional fields and states but never act on an unknown state.
- **Events:** versioned payloads with upcasters, so current projections can be rebuilt from history. Event payload schemas are defined apart from REST shapes ([ADR 0012](../../docs/adr/0012-rest-json-api-with-openapi.md)).
- **Change procedure:** classify each change as additive, new revision or breaking. Migrations preserve old IDs and values, backfill only reliably derivable facts, and mark unknown history as unknown. Keep old and new readers during rollout. Schema migrations are reversible SQL files that a person applies per batch to dev, then staging, then prod; in prod a migration only adds what the running code tolerates, and removal waits for a later release ([ADR 0019](../../docs/adr/0019-manual-reversible-migrations-with-dbmate.md)).
- Keep small contract fixtures (an old imported order, an old movement, an old layout, and newer records) that must still render and reconcile.

## Related
- [[Conceptual Data Model]]
- [[Event]]
