---
type: concept
status: draft
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Functional Requirements

The numbered requirements from the original draft, with the release that delivers each. Scope per release is set by [[Release Slices]]. Two original "Must" items land after release A: partial receipt (P3b, B) and prompt cross-browser updates (P8, C).

| ID | Priority | Release | Requirement | Done when |
|---|---|---|---|---|
| P1 | Must | A | List active orders with target, completed, remaining, station, status | Operator finds the seeded order quickly |
| P1a | Must | A | Create and release a versioned work order (spec, route, layout, labeling) | Warehouse and station views show only released instructions |
| P1b | Must | A | Plan a shared cutting job for at least two order items | One reservation and run yields separately allocated, traceable groups |
| P2 | Must | A | Typed locations; create raw lots natively | Each opening balance is attributable to lot, spec, location and receipt event |
| P3 | Must | A | Transfer a lot from warehouse to station input, including partial | Source and destination change equally |
| P3a | Must | A | Dispatch and receipt confirmations on one transfer | Concurrent or retried confirmations can't move stock twice |
| P3b | Must | B | Partial receipt and discrepancy | Received part processable; rest traceable in transit |
| P3c | Should | later | Resolve discrepancies with auditable entries | Originals visible; affected reservations flagged |
| P3d | Should | later | Report damage, quarantine, request replacement | Unusable stock can't be processed |
| P4 | Must | A | Report raw processing with explicit input, output, scrap, units | Ledger and produced lot reconcile |
| P5 | Must | A | Transfer WIP to a follow-up station and report partial processing | Parent lot and remaining input traceable |
| P6 | Must | A | Prevent duplicate transactions and negative balances | Retries don't duplicate |
| P7 | Must | A | Location balances, station queues, production and movement history | A manager can explain where material is |
| P8 | Must | C | Supervisor view updates promptly | A second browser sees changes within seconds |
| P9 | Should | B | Daily output history by station and product | Filters give consistent totals |
| P10 | Should | C | Seed and reset demo state | Demo repeats with known numbers |
| P11 | Should | B | Correction by compensating transaction with reason | Audit trail intact; descendants handled explicitly |
| P12 | Later | later | Authentication and permissions | Specified before any real use |
| P13 | Must | A | Stable IDs and versioned import, event and API contracts | Old fixtures still readable and reconcile |

## Related
- [[Verification Gates]]
