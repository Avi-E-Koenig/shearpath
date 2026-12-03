---
type: concept
subsystem: [production]
status: accepted
release: A
sources: ["[[Original Draft PRD]]"]
updated: 2026-12-03
---
# Station

A machine or work area capable of an operation (Guillotine 1, Laser 1, Folding 1). Each station has one input and one output [[Location]], and the operations it performs (cut, fold). A location belongs to at most one station.

The demo plant has two: the guillotine (cuts) and folding (folds). The operator picks the one they work at, and their screen shows its operations and inbox; the browser remembers the station's code. A [[Production Report]] names its station, which must perform the operation; the run records the station and keeps both locations. Runs from before stations have none.

## Station families
- **Raw-material transformation:** guillotine, saw, laser. Take sheet, bar or other raw stock and create new intermediate output. Input and output may use different units; yield and scrap are recorded explicitly.
- **Follow-up processing:** folding, carving, piercing. Take identified WIP and advance its route state. The system knows which input was processed and how many remain unprocessed.
- **Assembly:** combines component lots into an assembly. Part of the model, but deferred ([[Assembly Scope]]).

## Related
- [[Production Report]]
- [[Part Group]]
