---
type: concept
subsystem: [production, planning]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Output Variance

Actual good output that differs from plan.

## Shortfall
- Any below-plan output **immediately** emits an event and a planner task with planned versus actual, remaining input, current reservation, affected order and estimated recovery. It doesn't wait for material to run out.
- Only the short output's work order is affected; other orders keep their units.
- The operator chooses to **continue** (only with reserved, usable input, within the released work order) or **pause** ([[Work Order Pause and Resume]]).

## Surplus
- Extra good output is recorded as physical surplus with full lineage and its originally intended order, but is **not** credited to any order or released to its next step automatically.
- A planner task decides: allocate to the original order within an authorized revised quantity, assign to another eligible order, keep as general stock, or another disposition. The original report is unchanged.

## Related
- [[Production Report]]
- [[Routing Rule]]
