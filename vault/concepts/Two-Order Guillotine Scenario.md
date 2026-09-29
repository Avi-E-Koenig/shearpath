---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]"]
updated: 2026-09-29
---
# Two-Order Guillotine Scenario

The concrete acceptance scenario for the first demo. Its balance table doubles as the primary reconciliation test ([[Verification Gates]]).

- One raw lot: **10 aluminum sheets**, 1000 × 1500 × 2 mm. Sheet count is authoritative; no mass is inferred from dimensions.
- Order **O-101**: 8 panels, 500 × 500 mm, route guillotine → folding → finished goods.
- Order **O-102**: 6 blanks, 300 × 500 mm, route guillotine → finished goods.
- The planner reserves **2 sheets** for one shared [[Cutting Job]] under a zero-trim, zero-kerf, axis-aligned [[Cutting Profile]].
- Each sheet is cut into three 500 mm bands: two bands give two panels each; the third gives three blanks and one 100 × 500 scrap strip. Area check: 4×500×500 + 3×300×500 + 100×500 = 1000×1500 mm².
- The operator reports one grouped run: 2 sheets consumed, 8 A, 6 B, 2 scrap strips. A and B become separate [[Handling Unit]]s with separate order allocations.

| Milestone | Warehouse sheets | Station raw sheets | A WIP | B WIP | A finished | B finished | Scrap strips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Receipt | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| Issue and receipt | 8 | 2 | 0 | 0 | 0 | 0 | 0 |
| Cut | 8 | 0 | 8 | 6 | 0 | 0 | 2 |
| Fold A | 8 | 0 | 0 | 6 | 8 | 0 | 2 |
| Place B | 8 | 0 | 0 | 0 | 8 | 6 | 2 |

## Rules
- The two sheets are consumed once, against the shared run. Both output groups trace to the same raw lot, layout and run.
- Scrap strips are a separate [[Typed Quantity]], never summed with sheets or pieces.
- Retrying issue, receipt or reporting changes nothing ([[Idempotent Command]]).
- Unused stock left at a station and its return are modeled but belong to a later scenario.

## Related
- [[First Exception Script]] for release B's mid-production change to O-101.
- [[Scrap Record Shape]]
