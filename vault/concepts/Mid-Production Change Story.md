---
type: concept
status: draft
sources: ["[[Persona Interview]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Mid-Production Change Story

The classic failure, told in terms of the [[Two-Order Guillotine Scenario]]. Fictional.

## Today
Mid-morning, the customer behind **O-101** calls: they now need 6 panels, not 8. The call reaches the **planner**, who can't see from their desk how far O-101 has got. They walk to the warehouse: the two sheets left an hour ago. They walk to the guillotine: the shared run is already cut, 8 panels and O-102's 6 blanks. They walk to folding: the operator has folded 4 panels and is working on the 5th. Nobody told folding to stop, because nobody knew. The planner goes back to the office to work out what to do with the two extra panels; meanwhile folding finishes all 8.

Every person acted correctly with the picture they had. The picture was the problem.

## With Shearpath
1. The planner opens O-101 and sees its live state immediately: both sheets consumed in the shared run, 8 panels at folding, 4 already folded, O-102 finished and unaffected.
2. The planner releases a **plan revision** reducing O-101 to 6. The folding station is notified at once ([[Plan Revision Floor Notification]]), and the operator must **acknowledge** the new instructions before recording more work ([[Plan Revision With WIP]]).
3. The panels beyond the new quantity become **surplus** held for a planner decision, never silently credited ([[Output Variance]]).
4. The order timeline records the call, the revision, the acknowledgment and the disposition, so the supervisor sees who owns what and why.

## What this shows
- One shared, current picture replaces walking around.
- Changes reach the right station immediately and are confirmed, not assumed.
- History stays honest: nothing is rewritten, and the extra panels remain traceable.

## Open questions
- How does an accepted order's change or cancellation enter the system in the demo: a revised import ([[Order Import]]) or a planner action?
- ~~Should this story replace the label failure as the release B exception?~~ Yes, decided 2026-09-29 ([[First Exception Script]]).

## Related
- [[Personas]]
