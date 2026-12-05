# Shearpath — Design Overview

**Status:** living draft, updated 30 September 2026 · **Stage:** design, before release A

This document explains how Shearpath is meant to work and why. For what it does and who it's for, see the [product brief](product-brief.md). Every rule here has a detailed, linked note in the [knowledge vault](../vault/_index.md).

## Goals

1. **Numbers always reconcile.** Every balance can be explained from recorded facts, and the demo's balance table must match after every step.
2. **Nothing is double-counted.** Retries, double clicks and two people acting at once never move stock twice.
3. **History is never rewritten.** Mistakes and changes are corrected by adding records, not by editing old ones.
4. **Traces are honest.** The system never claims more detail than was physically recorded.
5. **The demo is safe to share.** Fictional data only, and one visitor can't break the demo for another.

## System context

```mermaid
flowchart LR
  upstream["Upstream order system<br/>(fictional)"] -- "CSV/JSON upload or HTTP API" --> api
  roles["Role views<br/>planner, warehouse, operator, supervisor"] <--> ui["Web UI<br/>(Next.js + MUI)"]
  ui <--> api["Shearpath API<br/>(TypeScript)"]
  api <--> db[("PostgreSQL<br/>ledger, events, projections")]
  db --> proc["Event processor"]
  proc --> db
  api --> adapter["Solver adapter"]
  adapter --> solver["PackingSolver<br/>(native binary)"]
  labels["Label service<br/>(later release)"] -.-> api
```

The server owns every quantity, validation and timestamp. The browser never computes stock; it shows what the server committed.

## Contexts

Shearpath is split into contexts, each with its own vocabulary. The [context map](../GLOSSARY-MAP.md) lists them with their glossaries and how they hand work to each other.

| Context | Responsibility | Key ideas | First release |
|---|---|---|---|
| **Ordering** | Import, validate and approve orders from the upstream system | One import pipeline for file and API; unique order items; revisions, never edits | A |
| **Planning** | Turn approved demand into released work orders and cutting jobs | Work orders and routes; cutting jobs shared across orders; layouts from the solver; versioned cutting profiles | A |
| **Inventory** | Raw material: what the warehouse holds and what is already claimed | Lots; intake; reservations; free quantity | A |
| **Production** | Cut parts, and what was actually made, from what, for whom | Runs and production reports; part groups; lineage; shortfall and surplus; corrections | A |
| **Coordination** | Get the right person to act next | Events; tasks, alerts and exceptions; help requests; escalation | B |
| **Stock Ledger** (shared kernel) | Where physical stock is, how much, and how it moved, for both raw material and cut parts | Append-only ledger; typed locations; two-sided transfers | A |
| **Labeling** | Map external scannable labels to internal IDs | Labels are aliases; internal IDs never change | Later |

```mermaid
flowchart LR
  ordering["Ordering"] --> planning["Planning"]
  planning --> inventory["Inventory"]
  inventory --> production["Production"]
  production --> inventory
  ordering --> coordination["Coordination"]
  planning --> coordination
  inventory --> coordination
  production --> coordination
  inventory --- ledger[("Stock Ledger<br/>(shared)")]
  production --- ledger
```

Inventory and Production own different stock (raw material and cut parts) but share one ledger, so every "where is it?" question has one answer ([ADR 0001](adr/0001-shared-stock-ledger-kernel.md)).

## Core model

### Stock is a ledger, not a number

Physical stock is an append-only list of signed movement lines, grouped by business transaction. Current balances are projections that can be rebuilt at any time by replaying the ledger. Here is the demo's material path through the ledger:

| Transaction | Lines |
|---|---|
| Receive lot | +10 sheets at warehouse |
| Dispatch to guillotine | −2 sheets at warehouse, +2 sheets in transit |
| Receive at guillotine | −2 sheets in transit, +2 sheets at guillotine input |
| Report cut | −2 sheets at guillotine input (consumed); +8 panels and +6 blanks at guillotine output; +1 scrap strip at scrap |

Rules that keep it trustworthy:

- A posted line is never changed. Corrections add compensating lines that point to what they correct.
- A transfer posts equal and opposite lines, so it can't create or lose material.
- Quantities carry their unit. Sheets, pieces, scrap strips, area and weight are never added together.
- No location may go below zero, checked inside the transaction.

Why a ledger rather than a table of quantities: [ADR 0002](adr/0002-append-only-stock-ledger.md).

### Reservations are claims, not movements

A reservation sets raw material aside for a cutting job without moving it: free quantity = usable stock − holds − active reservations. A cutting job can't start until its input is reserved, and no other order can take reserved stock. A reservation can name a specific lot or claim any matching stock, in which case the actual lot is recorded when it's issued. Inventory owns reservations ([ADR 0004](adr/0004-reservations-are-claims.md)).

### A handoff has two sides

Moving stock between locations takes two confirmations on one transfer: the sender confirms it left, the receiver confirms it arrived. In between, the material is in transit. It can't be used at the station, and it doesn't vanish from the books.

```mermaid
stateDiagram-v2
  [*] --> Requested
  Requested --> InTransit: sender confirms dispatch
  InTransit --> Arrived: receiver confirms full quantity
  InTransit --> Discrepancy: receipt short or can't be verified
  Discrepancy --> Arrived: remainder resolved
  Arrived --> [*]
```

A short receipt makes the confirmed part usable at once, while the rest stays visibly in transit until someone resolves it ([ADR 0003](adr/0003-two-sided-transfers.md)).

### Production records what actually happened

A production report records the input actually consumed and the output actually made, against a released work order or cutting job. One run of a cutting job can serve several orders: its input is consumed once, and each order gets its own part group. Output that differs from the work order is recorded as it is. A shortfall alerts the planner immediately; surplus parts are held for a decision rather than counted toward an order.

### Honest lineage

Large parts can carry their own identity. Small parts travel as part groups, and the system never pretends to know which sheet a loose piece came from if nobody recorded it. Every output links to its run and the input lots behind it, so the question "which sheets made O-101?" always has an answer at the level of detail actually captured.

## How a change is made

Every action that changes state follows the same path:

```mermaid
sequenceDiagram
  participant UI as Role view
  participant API as API
  participant DB as PostgreSQL
  participant EP as Event processor
  UI->>API: command with idempotency key
  API->>DB: begin transaction
  API->>DB: check key, versions and balances
  API->>DB: append ledger lines and a domain event (outbox)
  API->>DB: commit
  API-->>UI: committed result
  EP->>DB: read new events
  EP->>DB: create tasks and notifications (deduplicated)
```

- **All or nothing.** The ledger lines, lineage links and the event describing them commit together, or not at all.
- **Safe retries.** Each command carries an idempotency key. Sending it again returns the original result instead of acting twice. Database uniqueness constraints back this up.
- **Safe concurrency.** State changes use version checks, so when two people act at once, exactly one succeeds and the other sees the new state.
- **Events after commit.** The event processor reads committed events and creates tasks and notifications. It can retry freely; a failure there never undoes a business fact ([ADR 0006](adr/0006-transactional-outbox.md)).

## Change without rewriting history

- **Revisions, not edits.** Released work orders, layouts, cutting profiles and order items are frozen snapshots. A change creates a new revision; work already done keeps pointing at the revision it used.
- **Changes reach the floor.** Releasing a work order revision notifies every affected station immediately, and the station must acknowledge it before recording more work.
- **Corrections compensate.** A wrong production report is fixed by a linked correction showing old and new values. Once output has moved on, a correction needs approval, with a preview of everything it would affect.
- **Tasks are claimed.** Exceptions become tasks for a role; one person claims a task before acting, so two people can't resolve the same problem twice.

## The layout solver

Cutting layouts come from [PackingSolver](https://github.com/fontanf/packingsolver), an open-source C++ solver, in its guillotine-cutting mode.

1. Snapshot the demand, the stock and the cutting profile.
2. Run the solver as a separate process with a time limit.
3. **Validate its answer independently:** parts inside the sheet, no overlaps, every cut a straight guillotine cut, every ordered part present.
4. Show the candidate to the planner, who releases it or changes the inputs and runs again.

The solver only proposes geometry. It never reserves or moves stock, and a failure or timeout leaves everything unchanged ([ADR 0005](adr/0005-solver-behind-validated-adapter.md)).

## Contracts that can evolve

- Internal IDs are opaque and permanent. Upstream order IDs and label values live in separate mapping tables.
- The public API is versioned (`/api/v1`). Changes within a version only add fields; anything breaking gets a new version.
- Events carry a schema version, and old versions stay readable, so projections can always be rebuilt from history.
- A small set of old fixtures (an old order, an old movement, an old layout) must keep loading after every schema change.

## How correctness is checked

| Check | Example |
|---|---|
| Conservation | 10 received, 2 issued and consumed, 8 remain; scrap counted separately |
| Two-sided transfer | Repeated or simultaneous confirmations move stock once per side; nothing is processed before receipt |
| Shared run | One run links both orders to the same lot without consuming it twice |
| Task claims | Two simultaneous claims produce one owner |
| Failure isolation | A failed notification leaves committed stock untouched |
| Rebuild | Manager figures match the ledger after replaying it |

The demo's balance table is the first integration test. Release A is done when it passes after every step.

## Deliberate simplifications for the demo

To keep the demo focused, some things are simpler than a real plant would need:

- **Zero cut width and zero edge trim**, with straight cuts only. Real layouts would use a machine-specific profile.
- **Role switching instead of logins.** Anyone can act as any fictional role; it is not security ([ADR 0007](adr/0007-demo-role-switching.md)).
- **One site**, one guillotine and one folding station.
- **Exact-match stock only.** No substitution between material specifications.
- **In-app notifications only.** No email or chat delivery.
- **No external labels yet.** Parts are identified by internal IDs; scannable labels come later.

The model reserves room for each of these, but none is built until a release needs it.

## Technical stack (proposed)

TypeScript backend, PostgreSQL, and a TypeScript frontend, with WebSockets for live updates. The frontend began as Vue 3 and is being ported to a Next.js + MUI static export ([ADR 0023](adr/0023-nextjs-mui-static-frontend.md)).

The whole stack runs in Docker under one Compose file, and the hosting choice is deferred ([ADR 0008](adr/0008-docker-everywhere-host-deferred.md)). Solves run in solver worker containers fed by a PostgreSQL job queue, several at a time and scaled by adding workers ([ADR 0010](adr/0010-solver-workers-with-postgres-queue.md)). Release A shows a precomputed, validated layout with an optional live re-solve ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)). Commands that change stock run at SERIALIZABLE isolation with automatic retry ([ADR 0011](adr/0011-serializable-stock-commands.md)). The API is versioned REST/JSON, with schemas defined once in TypeScript and published as OpenAPI ([ADR 0012](adr/0012-rest-json-api-with-openapi.md)). Live updates reach the browser over Socket.IO on WebSockets, fed by the outbox ([ADR 0013](adr/0013-websocket-live-updates.md)). Staging serves the demo and prod holds real data ([ADR 0014](adr/0014-staging-and-prod-environments.md)), and all data is scoped by workspace, so demo visitors and later customers stay apart ([ADR 0015](adr/0015-workspace-scoped-data.md)). The code is one TypeScript monorepo managed with pnpm workspaces and Turborepo ([ADR 0016](adr/0016-pnpm-turborepo-monorepo.md)). The backend runs on NestJS with the domain kept framework-free ([ADR 0017](adr/0017-nestjs-backend-framework.md)). Data access is raw SQL through node-postgres ([ADR 0018](adr/0018-raw-sql-with-postgres-js.md)). Migrations are reversible SQL files that a person applies to dev, then staging, then prod ([ADR 0019](adr/0019-manual-reversible-migrations-with-dbmate.md)), and the services connect as a role that row-level security can't skip ([ADR 0020](adr/0020-database-roles-and-forced-rls.md)). How these fit together (services, code layout, schema, API, solve flow and testing) is in [architecture.md](architecture.md).

## Further reading

- [Architecture](architecture.md): how release A is built and run.
- [Product brief](product-brief.md)
- [Architecture decision records](adr/README.md)
- [Context map](../GLOSSARY-MAP.md): contexts, glossaries and how they relate
- [Release map](<../vault/Release Map.md>): every concept and decision, by the release that builds it
- [Decisions index](<../vault/Decisions Index.md>): what's settled, what's open, and why
- [Risks and assumptions](<../vault/concepts/Risks and Assumptions.md>)
