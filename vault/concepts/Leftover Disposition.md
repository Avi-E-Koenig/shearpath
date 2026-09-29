---
type: concept
subsystem: [production, inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Leftover Disposition

After a raw-material operation, every portion of input is accounted for, without pretending pieces and sheets share a unit.

- **Untouched input:** whole sheets issued but not processed stay at station input under the original lot. They can be returned, transferred or used in another authorized run.
- **Reusable remnant:** a usable leftover with its own identity and measured geometry. See [[Remnant]].
- **Scrap/offcut:** unusable material, moved to scrap with a typed measure and reason. Never available as stock.
- **Uncertain leftover:** unknown dimensions or quality. Held for inspection, never shown as eligible.

## Rules
- The operator records actual disposition at completion.
- Scrap and remnant quantities are [[Typed Quantity]]s, reconciled separately from sheet and piece counts.
- The observable shape of the demo's scrap record is open: [[Scrap Record Shape]].

## Related
- [[Production Report]]
