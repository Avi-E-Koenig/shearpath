---
type: concept
status: draft
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Functional Requirements

The numbered requirements from the original draft. Scope per release is set by [[Release Slices]].

| ID | Priority | Requirement | Done when |
|---|---|---|---|
| P1 | Must | List active orders with target, completed, remaining, station, status | Operator finds the seeded order quickly |
| P1a | Must | Create and release a versioned plan (spec, route, layout, labeling) | Warehouse and station views show only released instructions |
| P1b | Must | Plan a shared cutting job for at least two order lines | One reservation and run yields separately allocated, traceable groups |
| P2 | Must | Typed locations; create raw lots natively | Each opening balance is attributable to lot, spec, location and receipt event |
| P3 | Must | Transfer a lot from warehouse to station input, including partial | Source and destination change equally |
| P3a | Must | Dispatch and receipt confirmations on one transfer | Concurrent or retried confirmations can't move stock twice |
| P3b | Must | Partial receipt and discrepancy | Received part processable; rest traceable in transit |
| P3c | Should | Resolve discrepancies with auditable entries | Originals visible; affected reservations flagged |
| P3d | Should | Report damage, quarantine, request replacement | Unusable stock can't be processed |
| P4 | Must | Report raw processing with explicit input, output, scrap, units | Ledger and produced lot reconcile |
| P5 | Must | Transfer WIP to a follow-up station and report partial processing | Parent lot and remaining input traceable |
| P6 | Must | Prevent duplicate transactions and negative balances | Retries don't duplicate |
| P7 | Must | Location balances, station queues, production and movement history | A manager can explain where material is |
| P8 | Must | Supervisor view updates promptly | A second browser sees changes within seconds |
| P9 | Should | Daily output history by station and product | Filters give consistent totals |
| P10 | Should | Seed and reset demo state | Demo repeats with known numbers |
| P11 | Should | Correction by compensating transaction with reason | Audit trail intact; descendants handled explicitly |
| P12 | Later | Authentication and permissions | Specified before any real use |
| P13 | Must | Stable IDs and versioned import, event and API contracts | Old fixtures still readable and reconcile |

## Related
- [[Verification Gates]]
