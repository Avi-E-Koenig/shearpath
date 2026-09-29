# Production Operations — Domain and Workflow Specification

**Status:** Derived domain model · 29 September 2026  
**Authority:** Product rules are summarized from the [original draft](../production-operations-prototype-prd.md). Where this summary omits edge cases, consult the original; resolve contradictions before implementation.

## Core vocabulary

Inventory means a quantity of a defined item/lot at a typed location and condition. A stock movement changes a physical position. A reservation claims capacity for a job but does not move stock. A plan describes expected input/output; a production report records actual input/output. An event records a fact; a task records who must take a later action. Labels are external scannable aliases of stable internal identities.

| Entity | Meaning | Lifecycle or constraint |
| --- | --- | --- |
| Order item | Unique item definition owned by one order line | Imported and accepted revision, then planned in batches |
| Material lot | Homogeneous source material with specification and provenance | Received, held/reserved, issued, consumed or moved; whole-sheet count is authoritative |
| Production batch | A unit-quantity subset of demand with a route | May have its own material, layout and plan revision |
| Cutting job | One shared material/layout/run spanning allocations to multiple order lines | One physical input consumption, separate output allocations |
| Handling group | Counted units of the same order item, source and route state | May split by integer quantity; each new group retains lineage |
| Physical unit | Individually labeled piece | Stable ID across follow-up steps; new identity only for genuine transformation/assembly |
| Transfer | One physical handoff with dispatch and receipt confirmations | Requested → left/in transit → arrived or discrepancy |
| Remnant | Reusable leftover with its own measured geometry and identity | Starts at station output; eligible for new planning only after confirmed storage placement |
| Scrap | Unusable output with typed measure and source run | Cannot be treated as available raw stock |

## Roles and authorization

Permissions are functional roles, not job titles, and one person may hold several. Planning selects material and route; an issuer verifies physical candidates and releases approved issue; dispatch and receipt confirm distinct physical actions; operators report actual work; inventory control investigates discrepancies; approval roles handle exceptions; the maintainer defines event/routing policies. `View all tasks` grants global task discovery but no action permission. For the complete role/action matrix, see section 3 of the original draft. The public demo switches between fictional roles, so it does not demonstrate real authentication.

## Main workflow and state transitions

1. **Order intake:** File/API input becomes a canonical import command. Validate units, dimensions, quantity and source revision. Invalid records retain errors; accepted order items become immutable revisions. An approving-order role accepts valid items for planning.
2. **Planning:** Planner assembles one or more order batches into a cutting job, requests solver candidates, reviews geometry and source rules, and releases an immutable plan/layout/profile revision. Solver output is a proposal, never stock movement. A batch cannot start without a sufficient active pinned or flexible reservation.
3. **Raw stock:** Receive a homogeneous lot and location with an opening ledger movement. Reserve quantity; at issue, bind a flexible claim to actual lot(s) or use the pinned lot. Another order cannot draw reserved quantity.
4. **Handoff:** Confirm dispatch in one transaction: warehouse decreases and transit increases. Confirm receipt: transit decreases and station input increases. In partial receipt, only confirmed stock is processable; the rest remains traceable in transit and becomes a discrepancy.
5. **Cutting:** Operator selects received input and released layout and chooses per-sheet or grouped reporting. Report actual sheets consumed, distinct output groups allocated to their order lines, scrap and remnants. Stock deduction, output creation, lineage, variance, and event commit atomically. Do not convert sheet counts to piece counts by an implicit ratio.
6. **Follow-up work:** Transfer a group to folding through the same two-sided handoff. Processing may split a group by quantity: processed units advance route state and unprocessed units remain. Individually labeled units retain their own identity.
7. **Completion:** Only good units reaching their final route state and finished-goods location count toward completed demand. Intermediate WIP is shown separately.
8. **Exception:** Damage immediately holds reported quantity; replacement request goes to issuer for candidate lots, then planner for source selection. Label failures create a role task; an authorized exception may allow a specific movement with a temporary identifier. Corrections are compensating actions, never deletion of past reports.

## Inventory and lineage invariants

- On-hand by lot/location/condition reconciles from opening and subsequent signed movements. Transfer moves equal quantity between locations and neither creates nor consumes material.
- Usable free quantity excludes holds and active claims. Issue and processing recheck eligibility and nonnegative balances transactionally.
- A grouped run from multiple sheets/lots retains input contribution lines. If pieces were mixed without per-sheet observations, the trace may be composite and cannot assert a precise sheet-to-piece origin.
- Reported good output, rejects, scrap, and remnant have typed quantities. Geometric area can be reconciled separately; count, mass and area are never added together.
- Released plan, material spec, layout and cutting profile revisions remain attached to executed work. Changes create new revisions and explicit handling of in-flight WIP.
- Corrections show before/after and conflicts. After station completion or downstream dependency, an approval role is required. The first executable correction is limited to cases without conflicting downstream stock.
- Repeated client commands with the same idempotency key return the committed result. A retry cannot double-dispatch, double-consume or double-produce.

## Task workflow

Business transactions emit durable versioned events. Active maintainer rules create role-scoped tasks or notification intents after commit. Eligible users atomically claim a task before acting. The current claimant may release it to the role queue or request a named eligible person's review and takeover. Ownership changes only on acceptance; action permission checks both claim and domain authorization. Task completion follows the linked business action. Everyone can inspect the related task activity; only designated roles can discover the global open-task list or perform actions. Automatic stale-claim expiry is deferred.

## Data/behavior requiring separate design

The [technical specification](04-technical-specification.md) covers the ledger, event outbox, imports, solver boundary, and APIs. More detailed damage, remnants, reservation reallocation, route revisions, and correction impact rules remain in sections 4–6 of the original draft until their release is scheduled.
