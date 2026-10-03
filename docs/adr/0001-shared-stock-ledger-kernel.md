---
status: accepted
---
# Inventory and Production share a stock ledger kernel

Inventory owns raw material and Production owns cut parts, matching how a plant divides responsibility: the warehouse answers for raw stock, the floor for work in progress. Both kinds of stock are still tracked by one shared kernel (locations, signed ledger lines, two-sided transfers, typed quantities and balances), so a question like "how many O-101 panels are at folding, and are they folded?" is answered from one place and every transfer follows the same rules. Ownership passes at defined points: issued sheets remain Inventory's until a production report consumes them; the parts, scrap and remnants that report creates are Production's; a remnant becomes Inventory's raw material once it is confirmed placed in remnant storage.

## Considered options

- **Inventory owns all physical stock.** One owner and one ledger, but it puts the floor's work in progress under the warehouse, which isn't how responsibility works in a plant.
- **Separate ledgers per context.** Clean ownership, but two transfer mechanisms and cross-context stitching for every "where is it?" question.

## Consequences

- The kernel holds only stock mechanics (where, how much, how it moved). Business rules such as reservations stay in their context and never enter the kernel.
- Both contexts depend on the kernel, so changes to it must be additive and agreed by both.
