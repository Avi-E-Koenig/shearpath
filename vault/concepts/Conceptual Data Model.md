---
type: concept
status: draft
release: A
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Conceptual Data Model

The original draft's entity table is conceptual, not a schema. The full field list lives in the [[Original Draft PRD]] (section 6).

## Entity groups
- **Orders:** order, order item, order item definition, item template, import, external order mapping, order approval decision.
- **Planning:** work order, work order, route operation, cutting job, cutting job output allocation, cutting profile, solver job, layout candidate, layout revision, WIP route assignment.
- **Stock:** item, location, lot, lot derivation, inventory movement, inventory position, stock transfer, transfer confirmation, reservation, reservation pool, reservation event, remnant.
- **Production:** production run, production report, run input line, run output line, part group, tracked part, part group, material usage allocation, output variance.
- **Exceptions:** damage case, replacement request, warehouse candidate, replacement selection and lines.
- **Labels and events:** external label mapping, operational event, event definition, routing rule, notification/task.

## Cleanup required before migrations
- Replace polymorphic `origin_type/origin_id` and generic `entity_refs` with explicit provenance links or constrained references.
- Represent multi-lot reports with input and output line tables.
- Separate a part group's label from its stock content.
- Model reservations to pools and lots with enforceable constraints (no `lot_id_or_pool_id`).
- Separate task records from delivery records.

## Related
- [[Contract Evolution]]
