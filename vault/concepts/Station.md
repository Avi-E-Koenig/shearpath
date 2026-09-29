---
type: concept
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Station

A machine or work area capable of an operation (Guillotine 1, Laser 1, Folding 1). Each station has input and output [[Location]]s.

## Station families
- **Raw-material transformation:** guillotine, saw, laser. Take sheet, bar or other raw stock and create new intermediate output. Input and output may use different units; yield and scrap are recorded explicitly.
- **Follow-up processing:** folding, carving, piercing. Take identified WIP and advance its route state. The system knows which input was processed and how many remain unprocessed.
- **Assembly:** combines component lots into an assembly. Part of the model, but deferred ([[Assembly Scope]]).

## Related
- [[Production Report]]
- [[Handling Unit]]
