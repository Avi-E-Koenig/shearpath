# Glossary Map

Shearpath is split into contexts, each with its own language. Glossaries live under `docs/contexts/` until code exists, then move next to their code. Rules and rationale for each term are in the [knowledge vault](vault/_index.md).

## Contexts

- [Ordering](docs/contexts/ordering/GLOSSARY.md): orders from the upstream system: import, validation, approval, order items and their revisions.
- [Planning](docs/contexts/planning/GLOSSARY.md): turns accepted demand into released work orders, routes, cutting jobs and layouts, using cutting profiles and the solver.
- [Inventory](docs/contexts/inventory/GLOSSARY.md): raw material: lots, receipt, reservations, issue and free quantity.
- [Production](docs/contexts/production/GLOSSARY.md): cut parts and what actually happened at stations: runs, reports, output, lineage, variance, corrections.
- [Coordination](docs/contexts/coordination/GLOSSARY.md): who needs to act next: tasks, notifications and help requests raised from business events.
- [Auth](docs/contexts/auth/GLOSSARY.md): who may act: accounts, memberships and their roles, sessions, sign-in and its throttling, and demo mode ([ADR 0022](docs/adr/0022-self-hosted-accounts-and-sessions.md)).
- **Labeling** (later release): external scannable labels mapped to internal IDs.

## Shared kernel

- [Stock Ledger](docs/contexts/stock-ledger/GLOSSARY.md): locations, ledger lines, two-sided transfers and balances, shared by Inventory and Production ([ADR 0001](docs/adr/0001-shared-stock-ledger-kernel.md)).

## Relationships

- **All contexts → Coordination**: every context records events; Coordination turns those that need a person into tasks or alerts. A problem is always recorded as an event, never by editing history, and becomes a task only when someone must decide or act. A refused action records nothing.
- **Auth → all contexts**: every request carries a session and acts in one role the session holds; actions record the signed-in account beside the role. No context reads Auth's tables.
- **Ordering → Planning**: accepted order items become demand that the planner turns into work orders. An accepted order revision never changes a work order by itself; for an order already in production it raises a task for the planner, who releases a work order revision.
- **Inventory → Production**: issued raw material stays Inventory's until a production report consumes it; the parts, scrap and remnants the report creates belong to Production.
- **Production → Inventory**: a remnant becomes Inventory's raw material once it is confirmed placed in remnant storage.
- **Planning → Production**: released work orders and cutting jobs are what stations execute; each run records which work order or cutting job it carried out.
- **Planning → Inventory**: Planning asks Inventory to reserve raw material for a cutting job; Inventory checks free quantity and records the reservation, or refuses.
