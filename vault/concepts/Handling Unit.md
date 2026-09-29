---
type: concept
subsystem: [production, labeling]
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Handling Unit

What a label identifies: either one individually labeled piece or one counted group. The label may sit on the piece or on its carrier (box, cart, pallet); the carrier itself needs no inventory identity.

- **Physical unit (individual labeling):** quantity 1, a stable internal unit ID under its [[Order Item]]. For large parts or anything needing individual trace.
- **Counted group (group labeling):** quantity N of the same order item, route state and source. For small pieces that can't carry a label. The group is scannable; its members are not.

## Rules
- The operator chooses the labeling method per produced group of the same item and state.
- Follow-up work (folding, piercing) advances the same unit or group rather than inventing a new identity. Only genuine transformation or assembly creates child identities with explicit parent links.
- A group can split into labeled groups whose quantities sum to the original, each keeping lineage. Processing fewer than N moves the processed quantity on and leaves the remainder under the existing label.
- A loose member of a group has no guaranteed scan identity. The app never promises a unit history it didn't capture ([[Traceability Granularity]]).
- A labelable piece can be separated and individually labeled in a recorded transition; its earlier path inside the group still can't be reconstructed.
- Labels are external aliases of internal IDs ([[External Label]]).

## Related
- [[Plan Revision With WIP]]
