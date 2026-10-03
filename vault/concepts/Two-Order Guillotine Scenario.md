---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[First Demo PRD]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Two-Order Guillotine Scenario

The concrete acceptance scenario for the first demo. Its balance table doubles as the primary reconciliation test ([[Verification Gates]]).

- One raw lot: **10 aluminum sheets**, 1000 × 1500 × 2 mm. Sheet count is authoritative; no mass is inferred from dimensions.
- Order **O-101**: 8 panels, 500 × 500 mm, route guillotine → folding → finished goods.
- Order **O-102**: 6 blanks, 300 × 500 mm, route guillotine → finished goods.
- The planner reserves **2 sheets** for one shared [[Cutting Job]] under a zero-trim, zero-kerf, axis-aligned [[Cutting Profile]].
- The layout is PackingSolver's own result, pinned and validated ([ADR 0009](../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md)). Sheet 1 holds 6 panels. Sheet 2 holds 2 panels, 6 blanks and one 1000 × 100 scrap strip. Area check: 6×500×500 = 1000×1500 mm², and 2×500×500 + 6×300×500 + 1000×100 = 1000×1500 mm². An earlier hand layout cut both sheets alike, with a 100 × 500 strip each: same scrap area, one more strip.
- The operator reports one grouped run: 2 sheets consumed, 8 A, 6 B, 1 scrap strip. A and B become separate [[Part Group]]s with separate order allocations.

| Milestone | Warehouse sheets | Station raw sheets | A WIP | B WIP | A finished | B finished | Scrap strips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Receipt | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| Issue and receipt | 8 | 2 | 0 | 0 | 0 | 0 | 0 |
| Cut | 8 | 0 | 8 | 6 | 0 | 0 | 1 |
| Fold A | 8 | 0 | 0 | 6 | 8 | 0 | 1 |
| Place B | 8 | 0 | 0 | 0 | 8 | 6 | 1 |

## Rules
- The two sheets are consumed once, against the shared run. Both part groups trace to the same raw lot, layout and run.
- Scrap strips are a separate [[Typed Quantity]], never summed with sheets or pieces.
- Retrying issue, receipt or reporting changes nothing ([[Idempotent Command]]).
- Unused stock left at a station and its return are modeled but belong to a later scenario.

## Related
- [[First Exception Script]] for release B's mid-production change to O-101.
- [[Scrap Record Shape]]
