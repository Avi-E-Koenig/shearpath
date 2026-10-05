# Shearpath — Product Brief

**Status:** living draft, updated 5 October 2026 · **Stage:** design, before release A

I spent time in a small factory of about 50 people and saw how out of sync even a group that size can be. Everyone knew it was a problem and knew what it cost, but there was always something more urgent to deal with. Shearpath is built so that the problem can't wait: when something in the flow needs someone to step in, the system tells the right person as soon as it happens. When a change reaches a station, the station has to confirm it before reporting more work on the parts it affects.

If a 50-person team loses sync like this, a larger plant has it worse. Shearpath is meant for companies of any size.

## The problem

Four people keep the work moving, and each of them sees only their own corner:

| Person | What goes wrong today |
|---|---|
| **Planner** | Busy planning, pulled into reacting to faults and changes. Learns about problems late and second-hand. |
| **Warehouse lead** | Struggles to supply stock on time and to know quickly what is where. |
| **Supervisor** | Responsible for the whole floor, but often blind to what is happening across it. |
| **Station operator** | No quick way to ask for instructions or help, so a small question can stop a machine. |

None of them lacks skill. What they lack is a way to hear about a problem when it happens. When something changes, they find each other by walking over, and often that is too late.

### A typical failure

Mid-morning, a customer calls to cut an order from 8 panels to 6. The planner can't see how far the order has got, so they walk to the warehouse (the sheets left an hour ago), then to the guillotine (already cut), then to folding (4 panels folded, the 5th in progress). Nobody told folding to stop, because nobody knew. By the time the planner has worked out what to do, all 8 are folded.

A customer calling mid-process to change an order was routine. By the time the whole staff had heard about the change and acted on it, it was usually too late, and the result was chaos.

## What Shearpath does

**It tells the right person, right away:**

- **Changes reach the floor.** When a plan changes, the affected stations are told at once and must confirm before they continue.
- **Operators can ask for help** from the station, and the request goes straight to the person who can answer.

**And it keeps one record of the work, so those messages can be trusted:**

- **Orders** arrive from an upstream system, are validated, and are approved before anyone plans them.
- **Cutting jobs** combine parts from several orders on the same sheets, to waste less material.
- **Stock** is tracked by location and state. Stock claimed for an order is set aside without moving, and material that has left the warehouse but not reached the station shows as in transit, not as available.
- **Production** is recorded as it actually happened, not as planned. Differences from the plan are visible and never silently absorbed.
- **Every finished part can be traced** back through its run and cutting job to the sheets it came from, without claiming more detail than was actually recorded.

## The demo

All orders, stock and production data in the demo are fictional. A visitor switches between fictional roles and follows two orders through the plant:

1. 10 aluminum sheets (1000 × 1500 × 2 mm) arrive and are recorded as intake in the warehouse.
2. Two orders are imported and approved: **O-101**, 8 panels of 500 × 500 mm, cut then folded; and **O-102**, 6 blanks of 300 × 500 mm, cut only.
3. The planner chooses one cutting layout that fits both orders onto 2 sheets, and reserves those 2 sheets.
4. The warehouse confirms the sheets left; the cutting station confirms they arrived.
5. The operator reports the cut: 2 sheets used, 8 panels, 6 blanks and 1 scrap strip, each group assigned to its own order.
6. The panels are folded and finished; the blanks go straight to finished goods.
7. The manager sees where everything is and traces each order back to the sheets it came from.

Every step has known numbers, so the story doubles as an acceptance test. The milestones (the test also checks every step in between, including stock in transit):

| After | Warehouse sheets | Station sheets | Panels in progress | Blanks in progress | Panels done | Blanks done | Scrap strips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Intake | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| Issue, dispatch and receipt | 8 | 2 | 0 | 0 | 0 | 0 | 0 |
| Cut | 8 | 0 | 8 | 6 | 0 | 0 | 1 |
| Fold panels | 8 | 0 | 0 | 6 | 8 | 0 | 1 |
| Place blanks | 8 | 0 | 0 | 0 | 8 | 6 | 1 |

In release B the demo adds the failure above: the customer's system sends a revised O-101 (8 → 6), the planner is alerted before it's even approved, the folding station is told and confirms, and the two extra panels are held for a decision instead of being quietly counted.

**Success looks like this** (targets to test with a few observers, not measured results): a new visitor knows what to click within a minute, finishes the guided story in about three minutes, and can answer three questions from the screen: *Where are the other eight sheets? Which sheets made O-101? What happened to O-101's two extra panels?*

## Who it's for

Plant managers and planners at fabrication shops of any size who lose time and material because news reaches the floor too late.

## How it compares

| Today's options | Good at | Where Shearpath focuses |
|---|---|---|
| Spreadsheets and paper | Free and flexible | One shared record instead of copies that drift apart |
| Small-business MRP/ERP (e.g. MRPeasy, Katana, Odoo) | Orders, purchasing, lot tracking | The cutting job and the physical flow as one model |
| Job-shop ERP (e.g. JobBOSS², ProShop) | Quoting, costing, scheduling, time capture | Material lineage from sheet to finished part |
| Nesting software (e.g. SigmaNEST, Lantek, ProNest) | Optimized layouts, remnant stock | What happens after the layout: handoffs, actual output, order trace |
| Configurable MES platforms (e.g. Tulip) | Operator apps you build yourself | A ready-made model for this domain |

Shearpath doesn't replace these products. In a real plant, the gap it fills usually sits between a nesting tool and an ERP. In a software stack, it sits where an MES (manufacturing execution system) does: between the business system and the machines.

## Scope

| Release | What it delivers | Done when |
|---|---|---|
| **A — Private vertical slice** | The full two-order story: import and approval, receipt, shared cutting job and reservation, two-sided handoff, cut report, folding, finished goods, basic trace | Every balance in the table matches after each step, and retrying any action changes nothing |
| **B — Trust and exception** | Event timeline, task inbox, the mid-production change, operator help requests, simple report corrections, output history | A visitor can see who owns the exception and how it was resolved, without history being rewritten |
| **C — Shareable demo** | Guided walkthrough, responsive screens, live updates, resettable demo data, safe separation between visitors | A new visitor finishes the guided story in about three minutes |

**Modeled but not scheduled:** external scannable labels, damaged stock and replacement material, reusable remnants, merging stock lots, inventory corrections, task handoff between people, pausing and resuming batches.

**Out of scope:** ERP integration, real label printers, machine data, purchasing, costing, scheduling, multiple sites, assembly, irregular nesting, and real user accounts.

## Risks and open questions

**Top risks**
1. **The layout solver may not run where the demo is hosted.** It's a native program. The [packaging spike](../spikes/solver-packaging/README.md) showed it runs in a small container with good results. The demo shows a precomputed, clearly labeled layout and offers a live re-solve ([ADR 0009](adr/0009-precomputed-demo-layout-with-live-resolve.md)). The hosting choice is deferred, and everything runs in Docker ([ADR 0008](adr/0008-docker-everywhere-host-deferred.md)).
2. **Scope creep.** The model covers far more than release A. Every idea is tagged with the release that builds it, and anything else waits.
3. **Numbers that don't reconcile.** The balance table is the first automated test; nothing ships until it passes.
4. **Visitors interfering with each other** once the demo is public. The demo runs on staging, separate from prod, and all data is scoped by workspace ([ADR 0014](adr/0014-staging-and-prod-environments.md), [ADR 0015](adr/0015-workspace-scoped-data.md)). Per-visitor sandboxes are needed before release C.

**Open decisions**
- The exact shape of the scrap record.
- Canonical measurement precision for dimensions and cut width.
- Hosting: deferred until the project goes commercial; everything runs in Docker meanwhile ([ADR 0008](adr/0008-docker-everywhere-host-deferred.md)). The rest of the technical stack is settled; see the [design overview](design.md#technical-stack-proposed).

## Learn more

- [Design overview](design.md): architecture, core model and the demo's deliberate simplifications.
- [Knowledge vault](../vault/_index.md): the full model as linked notes, including every decision and where it came from.
- [Changelog](../CHANGELOG.md) and [releases](https://github.com/Avi-E-Koenig/shearpath/releases).
