---
type: concept
subsystem: [production, labeling]
status: accepted
aliases: [Handling Unit]
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-30
---
# Part Group

How Production identifies the parts a run creates. Almost everything moves as a **part group**; a **tracked part** is the exception for parts that need to be followed one by one.

- **Part group:** parts of the same [[Order Item]], in the same state and from the same run, moved and counted together under one identity. Its members aren't identified individually. Used for small parts, which is almost everything in the demo.
- **Tracked part:** one part with its own identity, followed individually through every step. For large parts or anything needing individual trace. Modeled, not in releases A or B.

## Rules
- The operator chooses per produced group whether its parts travel as a part group or as tracked parts.
- Follow-up work (folding, piercing) advances the same part group or tracked part rather than inventing a new identity. Only genuine transformation or assembly creates child identities with explicit parent links.
- A part group can split into part groups whose quantities sum to the original, each keeping its lineage. Processing fewer than all its parts splits it: the processed parts move on as a new part group and the rest stay under the original identity.
- A loose part from a part group has no identity of its own. The app never promises a history it didn't capture ([[Traceability Granularity]]).
- A part can be taken out of a part group and made a tracked part in a recorded step; its earlier path inside the group still can't be reconstructed.
- When scannable labels arrive in a later release, a label identifies a part group or tracked part; it may sit on the part or on its carrier (box, cart, pallet), and the carrier needs no identity of its own ([[External Label]]).

## Related
- [[Work Order Revision]]
- [[Production Report]]
