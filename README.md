# Shearpath

**Trace every cut, from raw sheet to finished part.**

Shearpath is a portfolio demo of production operations software for a fictional sheet-metal workshop. It follows customer orders through one shared cutting plan. Along the way it tracks the physical stock as it moves between stations and records what the operators actually produced. At the end, a manager can trace any finished unit back to the sheet it came from.

> **Status: design phase.** No application code yet. The design lives in the [`vault/`](vault/_index.md) knowledge base as a working draft, and every decision in it is open to revision.
>
> **Fictional data only.** Shearpath is a demonstration, not a production MES (manufacturing execution system). It contains no real company data and its role switching is not authentication.

## Why it exists

Factory data often lives in separate places. The cutting layout is in one tool, stock counts are in another and production reports are on paper. When those drift apart, nobody can say where material went or why an order is late. Shearpath explores what it looks like when orders, material, cutting plans, physical handoffs, actual output and task ownership share a single traceable record.

## The demo story

A visitor switches between fictional roles and follows two orders through the workshop:

1. **Intake:** 10 aluminum sheets (1000 × 1500 × 2 mm) are received into the warehouse.
2. **Orders:** O-101 (8 panels, 500 × 500, cut then folded) and O-102 (6 blanks, 300 × 500, cut only) are imported and accepted.
3. **Planning:** The planner picks one shared guillotine layout that fits both orders onto 2 sheets and reserves those sheets.
4. **Handoff:** The warehouse confirms the sheets left and the cutting station confirms they arrived. Stock in transit cannot be processed.
5. **Cutting:** The operator reports the run: 2 sheets consumed, producing 8 A-panels, 6 B-blanks and 2 scrap strips. Each group is allocated to its own order.
6. **Folding and completion:** The A-panels are folded and finished. The B-blanks go straight to finished goods.
7. **Trace:** The manager sees reconciled balances, order progress and a timeline from source to finish for each order.

Every step has fixed expected balances, so the scenario doubles as an acceptance test:

| After | Warehouse | Station raw | A WIP | B WIP | A done | B done | Scrap strips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Receipt | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| Issue + receipt | 8 | 2 | 0 | 0 | 0 | 0 | 0 |
| Cut | 8 | 0 | 8 | 6 | 0 | 0 | 2 |
| Fold A | 8 | 0 | 0 | 6 | 8 | 0 | 2 |
| Place B | 8 | 0 | 0 | 0 | 8 | 6 | 2 |

## Engineering ideas it demonstrates

- **Append-only stock ledger:** every movement is a signed ledger line. Balances are projections that can be rebuilt by replaying the ledger. A transfer never creates or consumes material.
- **Two-sided handoffs:** dispatch and receipt are separate confirmations, so material in transit is never counted as available at the station.
- **Reservations are claims, not movements:** reserved stock is unavailable to other orders, and the planner's approval of a layout doesn't move any material.
- **Idempotent commands:** a retried request returns the committed result and never double-counts.
- **Honest lineage:** individually labeled units keep a stable ID. Small pieces are tracked as counted groups, and the UI never claims per-piece history it doesn't have.
- **Typed quantities:** sheets, pieces, scrap strips, area and mass are never added together.
- **Durable events and tasks:** business facts emit versioned events through an outbox. Exceptions become role-scoped tasks with atomic claim and handoff.
- **Solver boundary:** guillotine layout candidates (targeting [PackingSolver](https://github.com/fontanf/packingsolver)) are validated independently before a planner releases them.

## Roadmap

| Release | Goal |
| --- | --- |
| **A: Vertical slice** | The full scenario above runs end to end and reconciles after every step. Retries are safe. |
| **B: Trust and exceptions** | Event timeline, role task inbox with claims, and one seeded label-service failure with recovery. |
| **C: Shareable demo** | A guided walkthrough of about 3 minutes, responsive views, a resettable dataset and a public deployment. |

Out of scope for now: ERP sync, real label providers, machine telemetry, costing, scheduling, multi-site operation, assembly and irregular nesting.

## Proposed stack

TypeScript backend, PostgreSQL, and a Vue 3 + TypeScript frontend. This isn't final: hosting, solver packaging and the realtime update transport are still to be decided and will be recorded as engineering decisions.

## Knowledge vault

[`vault/`](vault/_index.md) is an [Obsidian](https://obsidian.md) vault that holds the project's design as small, linked notes. Open the folder as a vault in Obsidian, or browse the Markdown here.

| Start with | Contents |
| --- | --- |
| [Vault home](vault/_index.md) | Entry point and indexes |
| [Concepts Index](<vault/Concepts Index.md>) | Domain terms and rules, grouped by subsystem |
| [Decisions Index](<vault/Decisions Index.md>) | Settled and open questions, including conflicts between sources |
| [Sources Index](<vault/Sources Index.md>) | The original design documents each note was distilled from |

The original intake documents are kept unchanged in [`vault/sources/2026-09-29 Intake/`](<vault/sources/2026-09-29 Intake/README.md>).
