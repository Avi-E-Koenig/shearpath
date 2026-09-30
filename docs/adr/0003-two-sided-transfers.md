---
status: accepted
---
# A transfer needs two confirmations, and in transit is a real location

Moving stock between locations takes a dispatch confirmation from the sending side and a receipt confirmation from the receiving side, on one transfer. Between them the stock sits in an in-transit location: it has left the source, can't be used at the destination, and hasn't disappeared from the books. We chose this over a single "move" action because the gap between leaving and arriving is exactly where plants lose track of material, and a station must never process stock nobody confirmed receiving.

## Considered options

- **Single move** (one action moves stock from A to B). Simpler, but it either credits the station before anything arrives or requires the receiver to do the whole move, and a short delivery can't be represented.

## Consequences

- A short receipt makes the confirmed part usable at once; the rest stays visibly in transit until someone resolves it.
- Every transfer has two actors and two timestamps, which the timeline and the supervisor view rely on.
