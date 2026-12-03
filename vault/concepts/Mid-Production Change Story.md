---
type: concept
status: draft
release: B
sources: ["[[Persona Interview]]", "[[Original Draft PRD]]"]
updated: 2026-12-03
---
# Mid-Production Change Story

The classic failure, told in terms of the [[Two-Order Guillotine Scenario]]. Fictional.

## Today
Mid-morning, the customer behind **O-101** calls: they now need 6 panels, not 8. The call reaches the **planner**, who can't see from their desk how far O-101 has got. They walk to the warehouse: the two sheets left an hour ago. They walk to the guillotine: the shared run is already cut, 8 panels and O-102's 6 blanks. They walk to folding: the operator has folded 4 panels and is working on the 5th. Nobody told folding to stop, because nobody knew. The planner goes back to the office to work out what to do with the two extra panels; meanwhile folding finishes all 8.

Every person acted correctly with the picture they had. The picture was the problem.

## With Shearpath
1. The customer's system sends a **revised O-101** (8 → 6 panels) through the normal [[Order Import]]. It is validated and waits for approval; the planner is alerted at once that a change is pending, so nothing is left to chance while it waits.
2. The order approver accepts the revision ([[Order Approval]]). Because O-101 is already in production, acceptance creates a exception instead of rewriting anything.
3. The planner opens the exception and sees O-101's live state immediately: both sheets consumed in the shared run, 8 panels at folding, 4 already folded, O-102 finished and unaffected.
4. The planner releases a **work order revision** reducing O-101 to 6. The folding station is notified at once ([[Revision Floor Notification]]), and the operator must **acknowledge** the new instructions before recording more work ([[Work Order Revision]]).
5. The panels beyond the new quantity become **surplus** held for a planner decision, never silently credited ([[Output Variance]]).
6. The order timeline records the revised import, the approval, the revision, the acknowledgment and the disposition, so the supervisor sees who owns what and why.

## What this shows
- One shared, current picture replaces walking around.
- Changes reach the right station immediately and are confirmed, not assumed.
- History stays honest: nothing is rewritten, and the extra panels remain traceable.

## As built (release B, #138)
The revision arrives after the shared cut and before any folding: all 8 panels are at folding, the planner splits off 2 as surplus, and folding folds 6. Release A folds whole part groups only, so the "4 of 8 already folded" moment above is deferred with partial folds.

The steps as built: the revised import alerts the planner; approving it opens an exception task that Dana claims; the claimed exception proposes work order revision 2 (8 → 6) and, on release, splits the 8 panels where they lie into two new part groups, 6 that continue and 2 held as surplus, with one balanced ledger transaction (nothing moves). Folding, with the panels at its input, gets a notice in its inbox (if the parts lay anywhere but a station's input, every operator would) and must acknowledge it (one click claims and resolves it, as Sam) before any fold of the revised work order; then it folds the 6. The planner gets a surplus decision task for the 2, claims it and keeps them as general stock: they leave O-101's demand without moving, and the supervisor's trace still shows them under O-101, back to their sheets. A revision is refused if the parts are in transit or already folded. The order timeline, read from the outbox events, tells every step with its role and time, in the supervisor's trace and the planner's exception; the supervisor also sees every open task and how long it has waited.

## Open questions
- ~~How does the change enter the demo?~~ As a revised import, decided 2026-09-29 ([[First Exception Script]]).
- ~~Should this story replace the label failure as the release B exception?~~ Yes, decided 2026-09-29 ([[First Exception Script]]).

## Related
- [[Personas]]
