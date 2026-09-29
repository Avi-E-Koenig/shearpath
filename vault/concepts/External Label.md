---
type: concept
subsystem: [labeling]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# External Label

An external labeling service issues **every** scannable label: raw lots, individual units, counted groups and remnants. Internally, everything uses stable internal IDs; a label is a versioned scan alias.

## Contract
- A label request names the internal target, purpose, format or template, and an idempotency key derived from the creating operation.
- Store provider, external label ID, scannable value, template version, request status, and the mapping to the internal ID. Provider plus external ID is unique; a retried timeout can't produce two effective labels for one target and purpose.
- Scanning resolves the value through the mapping. Ledger, plans and lineage always use internal IDs.
- Relabeling creates a new mapping version and retires the old value; history isn't rewritten.

## Rules
- The database transaction and the provider call can't commit atomically, so use a durable pending-label workflow (outbox plus idempotent retries). An entity shows its label as pending, issued, printed or failed.
- **A pending or failed label never erases or invalidates stock or production facts.**
- By default, ordinary picking and issue need the scannable label. Outage handling: [[Label Outage Handling]].
- The public demo uses a fictional adapter; no real provider.

## Related
- [[Handling Unit]]
- [[Material Lot]]
