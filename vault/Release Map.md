# Release Map

Every concept and decision note grouped by the earliest release that builds it (the `release` field). Framing notes (premise, personas, risks, alternatives) have no release. Scope per release: [[Release Slices]].

## Release A — private vertical slice

**Concepts**
- [[Conceptual Data Model]]
- [[Contract Evolution]]
- [[Cutting Job]]
- [[Cutting Profile]]
- [[Domain Event]]
- [[Functional Role]]
- [[Handling Unit]]
- [[Idempotent Command]]
- [[Inventory Position]]
- [[Layout Candidate]]
- [[Leftover Disposition]]
- [[Location]]
- [[Lot Selection Policy]]
- [[Material Lot]]
- [[Operational Metrics]]
- [[Order Approval]]
- [[Order Import]]
- [[Order Item]]
- [[Production Batch]]
- [[Production Plan]]
- [[Production Report]]
- [[Reservation]]
- [[Solver Adapter]]
- [[Station]]
- [[Stock Ledger]]
- [[Traceability Granularity]]
- [[Two-Order Guillotine Scenario]]
- [[Two-Sided Transfer]]
- [[Typed Quantity]]
- [[Verification Gates]]

**Decisions**
- [[Cutting Profile Versioning]]
- [[Demo Material]]
- [[Dimension Units and Precision]]
- [[Initial Technical Stack]]
- [[Layout Optimization Objective]]
- [[Live Solver Versus Precomputed Layout]]
- [[Lot Selection and Reservation Policy]]
- [[Order Intake and Approval]]
- [[Order Item Definition]]
- [[Output Labeling and Identity]]
- [[Raw Stock Intake]]
- [[Role Switch Presentation]]
- [[Run Reporting Granularity]]
- [[Scrap Record Shape]]
- [[Shared Cutting Jobs]]
- [[Solver Integration]]
- [[Two-Party Handoff Authorization]]
- [[WIP Staging Topology]]

## Release B — trust and exception

**Concepts**
- [[Help Request]]
- [[Material Usage Allocation]]
- [[Mid-Production Change Story]]
- [[Notification Rule]]
- [[Output Variance]]
- [[Plan Revision With WIP]]
- [[Production Report Correction]]
- [[Task]]

**Decisions**
- [[Event and Notification Layer]]
- [[First Exception Script]]
- [[Operator Help Requests]]
- [[Output Variance Handling]]
- [[Plan Revision Floor Notification]]
- [[Production Correction Policy]]
- [[Task Claims and Handoff]]
- [[WIP Route Revision]]

## Release C — shareable portfolio demo

**Concepts**
- [[Demo Experience]]

## Later — modeled, not scheduled

**Concepts**
- [[Batch Pause and Resume]]
- [[Damage Case]]
- [[External Label]]
- [[Inventory Correction]]
- [[Label Outage Handling]]
- [[Lot Split and Consolidation]]
- [[Remnant]]
- [[Replacement Request]]
- [[Task Handoff]]

**Decisions**
- [[Assembly Scope]]
- [[Damage and Discrepancy Handling]]
- [[External Labeling Service]]
- [[Inventory Loss Approval Thresholds]]
- [[Label Outage Policy]]
- [[Lot Consolidation Rule]]
- [[Reject and Rework Disposition]]
- [[Remnant Handling]]
- [[Replacement Material Flow]]
- [[Reservation Reallocation Authority]]
- [[Scheduling Scope]]
