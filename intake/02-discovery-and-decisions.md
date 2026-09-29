# Production Operations — Discovery and Decision Record

**Status:** Derived working record · 29 September 2026  
**Source of historical wording:** [Original draft](../production-operations-prototype-prd.md), unchanged

## Why this product

Avi wants a project that is rewarding to build and compelling to demonstrate to hiring managers or prospective customers. The opportunity identified in discussion is a factory workflow where orders, cutting plans, material movement, actual output, task ownership, and manager metrics can be traced together. The project draws on real operational familiarity, but the public demo uses a fictional workshop and no employer data. Market demand, buyer budget, and product-market fit have **not** been independently validated. This is a portfolio hypothesis, not evidence of a commercial market.

## Key observations and product hypotheses

| Observation or desire | Product hypothesis | What to learn from the demo |
| --- | --- | --- |
| Cutting layouts and production reports become hard to connect to inventory and downstream work | A shared order/material/run trace gives a useful operational picture | Can an unfamiliar viewer explain where an item came from and where it is? |
| Jobs can draw from flexible or pinned stock but must respect reservations | A reservation gate plus exact source recording prevents apparent stock conflicts | Can a planner and warehouse role see the same free-versus-claimed quantity? |
| Small pieces are often moved as groups; large pieces may have individual labels | Tracking granularity must reflect what was physically identified | Does the UI avoid promising a unique history for an unlabelled loose piece? |
| Physical handoffs involve leaving, transit, and arrival | Separate confirmations give trustworthy station availability | Does a viewer understand why dispatched material is not yet processable? |
| Exceptions need accountable people | Durable events and a claimable task inbox make ownership visible | Can the viewer see who must act and what business action resolves the task? |

These are hypotheses from product discovery, not quantitative customer research. A subsequent validation step could show the walkthrough to a few planners, warehouse workers, station operators, and engineering interviewers and capture where they get confused or what they value.

## Decisions currently shaping the first demo

| Topic | Agreed direction | Product consequence |
| --- | --- | --- |
| Material and flow | 1000 × 1500 × 2 mm aluminum; guillotine then folding for one item; cut-only for another | Concrete two-order acceptance scenario with reconciled quantities |
| Orders | Import fictional orders by file/API; unique order-owned items; templates may prefill | Import history and approval precede planning |
| Source stock | Receive raw lots inside the app; reserve two sheets before this job starts | Stock intake and planning are separate functions |
| Cutting | PackingSolver guillotine mode, reusable/versioned profiles, planner review | Geometry proposal is separate from release and consumption |
| Physical stock | Lots and typed locations; issue and receipt are distinct; consumption occurs at processing | Transit cannot be silently counted as station input |
| Output identity | Individual IDs when physically labeled; counted homogeneous groups for small pieces | Group lineage is honest about limits of piece-level tracing |
| Labels | External service owns required scannable labels; internal IDs remain stable | First demo may use a fictional provider implementation |
| Events and tasks | Maintainer owns versioned rules; durable events create intents/tasks; role-based inbox and atomic claim | No delivery adapter commitment in this phase |
| Visibility | Everyone sees task activity via related case; `view all tasks` role sees global list | Discoverability and action permission are separate |
| Stale claims | No automatic expiry or forced release now | Claimant can voluntarily release or request named takeover |

## Unresolved or deferred decisions

| Decision | Current impact | When to revisit |
| --- | --- | --- |
| Exact scrap/rework disposition and whether rejected units can re-enter a route | First happy path only needs classified scrap strips | Before broader exception/rework release |
| Direct station-to-station versus staging transfer | First scenario can show a direct, recorded transfer as a proposed implementation choice | Before finalizing general transfer topology |
| Solver dimensional precision, tolerance, realistic trim/kerf profile | Zero-trim/zero-kerf is an explicit demo simplification | Before claiming machine-ready layouts |
| Loss and cross-order reallocation approval thresholds | Basic demo avoids a loss/cross-order exception | Before implementing high-impact correction flows |
| Stale claim recovery/escalation | Claimed task can remain claimed | After initial inbox demonstration |
| Real label and notification delivery adapters | No adapter selection yet | When integrating a real provider/channel |
| Actual product audience and willingness to pay | Portfolio audience is known; buyer persona is not validated | After observing demos/interviews |

## Decision-log convention going forward

Add one entry per material change: **ID, date, question, decision/status, rationale, affected release, affected documents, and revisit trigger**. Mark tentative defaults as proposals. Supersede an old entry by linking a newer one rather than silently rewriting history. The original draft's numbered decisions remain intact as the historical source; this record summarizes their current effect.

## Historical decision transcript

The following appendix is copied from section 10 of the original draft so the complete decision history remains accessible alongside the new documents. It contains earlier questions subsequently resolved elsewhere; it is not an active backlog.

### Original section 10 — verbatim historical entries

**Decision history.** Entries below preserve earlier questions and their later resolutions. They are not a live implementation queue; use the readiness assessment and release slices above to select immediate work. Still unresolved for later specification are reject/rework disposition, direct station-to-station transfer versus staging, solver dimensional tolerance, and approval thresholds for inventory loss or cross-order reallocation. External label ownership, outage behavior, event-policy ownership, and notification routing have subsequent decisions below.

**Safe to defer beyond the first demo:** multi-component assembly, irregular remnant nesting, manual layout editing, automated resolution of downstream correction conflicts, advanced scheduling/priority, and cost allocation. The demo audience and presentation copy can be chosen when the working flow exists.

1. **Labeling granularity:** Decision: after processing, choose individual labels (one per unit) or a group label (one label for N units of the same item/state/source). A group label may sit on a container; the container itself need not have a separate inventory identity.
2. **Raw usage:** A layout revision defines expected yield; a production run records actual sheets used, item quantities, scrap, and reusable remnants. Confirm how the operator chooses or receives an approved layout.
3. **Yield and rejects:** Where do cutting offcuts, downstream rejects, reworkable items, and usable leftovers go? Define distinct destinations and whether rejects can re-enter a route.
4. **Processing state:** Decision: one stable physical unit ID under the unique order item advances through route states; genuine transformation/assembly uses explicit parent-child unit links.
5. **Staging:** Must WIP pass through a shared WIP warehouse, or can it transfer directly station-to-station? Both can be represented by locations.
6. **Unit handling:** Sheets, kilograms, linear length, and pieces need typed units; how much geometry/dimensional stock tracking matters for a useful demo?
7. **Assembly:** Which component inputs and partial assembly behavior belong in the first public demo? v0.2 defers multi-input assembly.
8. **Corrections:** If an output lot has already moved or been processed, how are erroneous upstream reports corrected? Never delete or silently reverse dependent stock.
9. **Demo audience:** Recruiters, prospective factory customers, or both? This affects copy and depth.
10. **Material source authority:** Decision: the plan supports open eligible lots, exclusion of reserved quantity, and a hard pinned lot. The chosen lot is always recorded at issue.
11. **Reservation policy:** Decision: reserved quantity is unavailable to other orders under every lot-selection mode. An authorized release/reallocation is a separate, audited action with explicit treatment of affected orders.
12. **Inventory responsibility:** Define who owns receiving, corrections, warehouse issue/return, and confirmation when material physically arrives at a station. Distinguish requesting a move from executing and confirming it.
13. **Reservation timing and authority:** Decision: planner decides when to reserve, before or after release; an unreserved plan cannot start. Pinned and flexible exact-specification claims both hold real stock capacity. Authority for releasing/reallocating another order's claim remains open.
31. **Reservation quantity:** Decision: planner can split an order line by finished-item unit quantity and reserve input for one batch at a time. Only that batch must be adequately reserved before it starts.
32. **Batch layout flexibility:** Decision: separate batches of the same order line may use different approved layouts and material lots; preserve per-batch lineage.
33. **Mixed-output layout:** Decision: one cutting job/layout/run may produce multiple item SKUs for order lines across orders; raw consumption is recorded once and outputs are allocated separately.
34. **Shared material attribution:** Decision: expose detailed source-to-layout-to-output/order usage and calculated material share, clearly labeled by method and completeness. Physical consumption remains one ledger deduction per source line; cost allocation is later.
35. **Run reporting granularity:** Decision: processor chooses per-sheet or grouped reporting for a compatible layout/run; captured trace explicitly indicates its actual granularity.
36. **Surplus output:** Decision: report physical extra units as a variance and hold allocation for planner decision; never silently count them toward an order.
37. **Shortfall notification:** Decision: any reported below-plan good output immediately creates an event and planner action, even if remaining capacity might recover it.
38. **Continue after shortfall:** Decision: station operator chooses continue or pause. Continue is bounded by existing plan/reservation; pause records reason and notifies planner.
39. **Paused batch reservation:** Decision: pause does not release a reservation. Planner may keep, reduce, release, or reallocate unused quantity; issued stock also needs physical disposition.
40. **Resume authority:** Decision: operator requests planner approval to resume any paused batch. Planner approves or denies against current plan/reservation; operator explicitly restarts after approval.
41. **Resume with plan change:** Decision: revise/release the plan first, then approve the separate resume request against that revision. Combining UI actions can be evaluated later.
42. **In-flight WIP on revision:** Decision: planner chooses for identified existing WIP whether to keep the old route or assign it to the revised route; validate compatibility and retain original historical revision.
43. **Partial WIP reassignment:** Decision: planner may split a grouped handling unit by integer quantity into labeled groups on old and new routes, preserving lineage and total count.
44. **Route-change acknowledgment:** Decision: report-processing role explicitly acknowledges new group/revision instructions before further work; a later revision requires a new acknowledgment.
45. **Incorrect production report:** Decision: operator may self-correct their own report using an append-only correction while station work is open and output has no downstream dependencies; otherwise they request approval.
46. **Self-correction cutoff:** Decision: approval required after station completes its work or affected output moves/is committed downstream, whichever occurs first. No additional time limit specified.
47. **Correction approval:** Decision: approve production correction is a dedicated functional role. It sees inventory, downstream, reservation, and order impact; other role actions still require their own authorization.
48. **Correction execution:** Decision: show before/after and conflicts before approval. Conflict-free compensating entries can post atomically after revalidation; physical/downstream conflicts require coordinated actions first.
49. **Correction preview scope:** Decision: first prototype automatically handles straightforward quantity corrections without downstream dependencies; complex cases show impact/conflicts and route to manual resolution.
50. **First demo scope:** Decision: mixed-output layout spanning multiple orders is in the first shareable demo, with one shared material consumption record and distinct order output allocations.
51. **Layout authoring:** Decision: app generates candidate layouts using a PackingSolver-style native solver integration; planner reviews and releases one. No external attachment required for core demo.
52. **First solver mode:** Decision: guillotine-compatible rectangular cutting through rectangleguillotine; laser nesting is later.
53. **Guillotine profile ownership:** Decision: reusable versioned cutting profile selected by planner; solver and released layout snapshot its revision.
54. **Job-specific profile changes:** Decision: duplicate and edit a reusable profile; edits create a new revision once used. A job selects and snapshots a profile revision, rather than storing untracked overrides.
55. **Optimization objective:** Decision: fulfill selected job demand as a hard requirement, then minimize raw material used and non-reusable scrap; reusable remnants are tracked separately.
56. **Solver input choice:** Decision: planner chooses a pinned lot/remnant, an allowed subset, or all eligible stock; chosen source constraints are retained through release.
57. **Reusable remnant threshold:** Decision: planner classifies each candidate leftover as expected reusable remnant or scrap; solver suggestions are advisory, no fixed threshold required.
58. **Layout adjustment:** Decision: planner may rerun with changed inputs or manually edit a candidate in the app. PackingSolver supplies solving/output, not a documented manual editor; the app must build editing and guillotine validation.
59. **Manual editor in first demo:** Decision: first demo has visual review, constraint changes, and regeneration. Manual placement editing with cut-tree validation is later.
60. **Item geometry source:** Decision: define item dimensions when an order is created; solver uses a versioned order-line item definition.
61. **Repeat items across orders:** Decision: each order item has unique identity; reusable templates prefill new items. Identical geometry never silently pools output stock across orders.
62. **Order intake:** Decision: first demo imports orders/items from a fictional external system, preserving source IDs and revision history; internal order items remain unique.
63. **Import transport:** Decision: both CSV/JSON file upload and HTTP API share one validation/idempotency/mapping pipeline.
64. **Import acceptance:** Decision: approve order functional role accepts/rejects technically valid imported orders before they become plannable.
65. **Approval granularity:** Decision: role holder chooses whole-order or per-item decisions; partially accepted order exposes accepted lines only to planning.
66. **Upstream feedback:** Decision: first demo keeps approval/rejection minimal and internal; manual phone/email communication handles most clarifications. No automated outbound feedback; API status lookup can expose current state.
67. **Incomplete order item:** Decision: strict reject of invalid records with field-specific errors, no clarification state that bypasses validation; valid batch records may proceed.
68. **Dimension units:** Decision: accept explicitly declared supported units, normalize to millimeters, and reject invalid or unsafe converted values while preserving the original input.
69. **Geometry precision:** Choose canonical decimal precision and tolerance for dimensions/kerf so conversion, solver integer scaling, and layout validation agree.
70. **Due date and priority:** Decision: defer internal scheduling and priority behavior beyond first demo; imported hints can be displayed as reference only.
71. **Scheduling granularity:** Deferred with scheduling scope; revisit header versus item/batch dates later.
72. **Raw-stock intake:** Decision: create initial material lots inside the app, posting opening/receipt movements; orders still arrive through file/API import.
73. **Intake authority:** Decision: receive inventory functional role creates a lot and confirms its initial warehouse location as one receipt transaction.
74. **Lot label source:** Decision: external labeling service manages scannable raw-lot labels over API. Internal lot ID remains stable and provider label is a versioned scan alias; supplier reference is separate.
75. **Label outage:** Decision: a functional role may authorize a documented unlabelled movement of a specific lot using an alternate internal identifier; otherwise ordinary issue waits for the external label.
76. **Exception scope:** Decision: review each unlabelled movement separately; approval binds to one transfer proposal and never authorizes future movements by implication.
77. **Loose-unit identification:** Decision: individually label pieces where practical; small unlabelable pieces are a stated group-tracking exception. A loose member of such a group has no guaranteed unique scan identity.
78. **Output label service:** Decision: the external service issues any required label, including raw lots, individual units, groups, and remnants; one typed adapter maps labels to stable internal IDs.
79. **Output label outage:** Decision: report-processing operator decides separately for each affected output movement to hold or proceed with a reliable temporary internal identifier; raw material keeps its separate authorization role.
80. **Label incident routing:** Decision: immediately assign one task to a dedicated resolve labeling incidents functional role; map people to it later. Planner visibility and escalation timing remain to define.
81. **Planner notification for label failure:** Decision: maintainer configures whether/when the planner receives an alert; the label incident task still routes to resolve labeling incidents.
82. **Notification channels in first demo:** Decision: implement the durable event/rule/notification-intent layer and a queryable task/timeline surface; choose delivery adapters later.
83. **Event-layer presentation:** Decision: include a lightweight role-scoped in-app task inbox and detail view in the first demo, backed by the event/task API. Task resolution follows the underlying business action; delivery adapters remain deferred.
84. **Task claim:** Decision: an eligible role holder must atomically claim an open task before acting. Both claim ownership and business-state validation guard against duplicate action.
85. **Claim handoff:** Decision: claimant can release a task to the role queue or request a specific eligible person to review and claim it. Ownership stays with the claimant until the recipient accepts an atomic takeover; declined requests leave it with the claimant. Automatic timeout, forced release, and escalation for abandoned claims are deferred beyond the current phase.
86. **Task event visibility:** Decision: every signed-in user can view task activity, including claim and takeover transitions. Only the named recipient receives an actionable takeover inbox entry, and role/business authorization still controls who may act. Record actor, time, old/new owner and status, and reason where applicable.
87. **Global open-task view:** Decision: define a `view all tasks` functional role for read-only global discovery of open and claimed tasks; ordinary users see only their role-based actionable queue and named requests. Assign people to this role later. Task event history remains visible to all signed-in users.
88. **Stale claims:** Decision: no automatic expiry or special forced-release mechanism in the current phase. Revisit recovery policy after the claim, voluntary release, and requested takeover flow is demonstrated.
89. **Demo material:** Decision: use 2 mm aluminum sheets, 1000 × 1500 mm, for the first concrete guillotine scenario. The dimensions determine cutting geometry; any displayed weight carries its own source and precision.
90. **Demo issue quantity:** First walkthrough reserves and issues the two sheets needed for the shared cutting job. Unused stock at a station and return are supported by the model but demonstrated in a later scenario.
14. **Transfer discrepancy:** Decision: an inventory controller investigates and records auditable adjustments; confirmed partial arrival can be processed while the remaining quantity is investigated. Decide correction approval thresholds and who can sign off on losses or changes affecting reserved orders.
15. **Damage reporting:** Decision: the reported quantity is held immediately; the identified undamaged remainder may continue. Inventory-controller validation determines disposition later.
16. **Replacement trigger:** Decision: processor can request replacement immediately; issuer presents physically usable candidate lots, then planner chooses one and approves allocation. Neither can draw reserved stock for another order through this flow.
18. **Pinned-plan exception:** Decision: planner revision is required before a substitute lot can replace a pinned lot; issuer still provides physical approval. Clarify any planning manager approval for revisions impacting other orders.
19. **Replacement review order:** Decision: issuer first identifies physically available lots; planner then chooses the source lot for the order. Final allocation rechecks availability atomically.
20. **Multi-lot replacement:** Decision: planner can allocate one replacement request across multiple available lots, with quantity and transfer tracked for each.
21. **Lot consolidation meaning:** Decision: issuer can combine quantities from multiple source lots into one new lot, recording each parent contribution. Initial guardrail: only free, compatible quantities; reserved material needs explicit migration rules.
22. **Compatibility for new consolidated lot:** Decision: exact specification match by default, including grade, dimensions, thickness, unit, and quality status; no implicit substitution.
23. **Remnant geometry:** Provisional prototype choice: measured rectangles can be eligible for compatible rectangular layouts; irregular shapes retain a reference and require manual geometry review. Revisit exact 2D outline/nesting after the basic inventory flow is demoable.
24. **Remnant handoff:** Decision: operator's report makes a sufficiently specified remnant eligible immediately at its reported location, without inventory-controller acceptance; irregular pieces still need geometry review.
25. **Remnant location:** Decision: both are allowed. A remnant begins at station output and can stay there or move to dedicated storage through a recorded transfer; reporting it does not imply it moved.
26. **Remnant reservation while at a station:** Decision: planner can reserve/select it for a future order only after confirmed arrival at a defined remnant storage location. Station output and in-transit quantities remain visible but unallocatable.
27. **Remnant storage receipt:** Decision: a storage receiver role confirms arrival and exact storage placement. Users may be assigned this and other roles later.
28. **Return initiation:** Decision: operator emits a pickup request; it notifies an assigned collection role. Pickup and storage receipt are separate physical confirmations.
29. **Collection responsibility:** Decision: route remnant pickup to the confirm dispatch/pickup role scoped to its source station/site. User assignments and any job titles come later.
30. **Two-party handoff:** Decision: each confirmation is authorized by its functional role and records the actor. No universal different-person restriction; user-role assignment and optional separation policy can be set later.
17. **Notification ownership:** Decision: maintain event policies role configures event definitions and notification routing, timing, channels, and escalation. Core domain facts remain immutable.

