---
type: concept
subsystem: [planning, inventory]
status: accepted
release: A
sources: ["[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Lot Selection Policy

Part of every work order: which lots the warehouse may draw from.

| Policy | Worker may select | Validation at issue |
|---|---|---|
| Open eligible | Any lot matching spec and usable status, within free quantity | Enough unreserved quantity at the source |
| Exclude reserved | Matching lots with unreserved quantity | A partly reserved lot supplies only its free part |
| Pinned lot | Only the named lot | Substitution rejected even if another lot matches; a shortage becomes a planner exception |

## Rules
- The system never silently substitutes a lot when the work order requires a specific one.
- Warehouse and operator see why a lot is eligible or unavailable.
- The chosen lot and the policy are recorded with each issue and production run.

## Related
- [[Reservation]]
- [[Replacement Request]]
