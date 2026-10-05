---
status: accepted
---
# Reservations are claims on stock, owned by Inventory

A reservation sets raw material aside for a cutting job without moving it, and a cutting job can't start until its input is reserved. Inventory owns reservations, so free quantity is computed and checked in one place, atomically, against the same numbers the warehouse sees. We chose claims over moving stock to a "reserved" location because a claim can name a specific lot or any matching stock, can be cancelled or reallocated without anyone touching material, and doesn't pretend something moved when it didn't.

## Considered options

- **Move reserved stock to a reserved location.** Easy to see, but it records a movement that never happened physically and can't express "any 2 sheets of this spec".
- **Planning owns reservations.** Keeps planning logic together, but splits free-quantity checks across two contexts and makes two simultaneous reservations hard to get right.

## Consequences

- Planning asks Inventory to reserve and must handle a refusal.
- A reservation that doesn't name a lot is bound to actual lots when the stock is dispatched.
