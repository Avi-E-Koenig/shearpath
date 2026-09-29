---
type: reference
status: draft
sources: ["[[Alternatives Research]]"]
updated: 2026-09-29
---
# Alternatives Landscape

How small and mid-sized fabricators handle this work today, and where [[Shearpath Product Premise|Shearpath]] fits. Vendor capabilities are as claimed by vendor and review pages, not verified hands-on.

| Category | Examples | Strong at | Typical scope boundary |
|---|---|---|---|
| Spreadsheets and paper travelers | Excel, printed job sheets | Free, flexible, familiar | No shared truth: stock, plans and reports drift apart; no concurrency safety or audit trail |
| SMB manufacturing ERP / MRP | MRPeasy, Katana, Odoo Manufacturing | Orders, BOMs, purchasing, lot and serial tracking | General-purpose; shared-sheet nesting is typically delegated to a separate nesting tool (nesting vendors advertise ERP/MRP sync for this) |
| Job-shop ERP | JobBOSS², ProShop | Quoting, job costing, scheduling, shop-floor time capture, quality records | Broad business suites; depth on cutting-plan-to-stock lineage varies |
| Nesting / CAM software | SigmaNEST, Lantek, ProNest | Optimized nests, remnant databases, machine programs, ERP/MRP sync | Plans the cut and manages remnant stock; order-level execution and trace typically live in the connected ERP |
| Frontline ops / composable MES | Tulip | No-code operator apps, data collection, configurable traceability | A platform to build on; the domain model is yours to design |

## Positioning
Shearpath is a demo, not a competitor to these products. It focuses on the **seam between the cutting plan and the physical flow**: one sheet feeding several orders ([[Cutting Job]]), stock that is claimed but not moved ([[Reservation]]), material that has left but not arrived ([[Two-Sided Transfer]]), what was actually cut versus planned ([[Production Report]]), and a trace that is honest about what was observed ([[Traceability Granularity]]). In a real plant this seam usually spans a nesting tool and an ERP; Shearpath shows it as one coherent model.

In a stack, Shearpath would sit where an MES does: between the ERP (orders, purchasing, costing) and the machines (nesting output, cutting).

## Rules
- Don't claim a named product *can't* do something without verifying it; describe Shearpath's focus instead.
- Refresh vendor claims before quoting them publicly.

## Related
- [[Product Market Validation]]
- [[PackingSolver]]
