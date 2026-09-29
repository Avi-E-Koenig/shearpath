---
type: concept
subsystem: [inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Location

A named place or logical holding area with a type. The prototype has one site.

| Type | Example |
|---|---|
| Warehouse storage | Raw warehouse rack A1 |
| Station input | Guillotine input |
| Station output | Guillotine output |
| Transit | In-transit location linked to one transfer |
| Remnant storage | Defined storage for reusable [[Remnant]]s |
| Scrap | Scrap bin |
| Finished goods | Finished goods area |

## Rules
- Only good units at their final route state in a finished-goods location count toward completed demand.
- Transit is a real location, so material between two confirmations is never silently counted as station input ([[Two-Sided Transfer]]).
- Whether WIP must pass through shared staging or may move station to station is open: [[WIP Staging Topology]].

## Related
- [[Station]]
- [[Inventory Position]]
