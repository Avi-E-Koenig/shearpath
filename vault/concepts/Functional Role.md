---
type: concept
status: accepted
release: A
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]"]
updated: 2026-09-29
---
# Functional Role

A permission bundle, not a job title. One person may hold several roles; assigning people to roles and job titles is deferred. Every action records its actor.

| Role | Allowed actions |
|---|---|
| Plan production | Draft and revise route, material spec, layout, labeling; select replacement lots |
| Approve order | Accept or reject technically valid imported orders |
| Manage cutting profiles | Create, duplicate, edit and retire [[Cutting Profile]]s |
| Approve planning exception | Decide conflicts affecting other orders or pinned plans |
| Verify material availability | Inspect stock and offer candidate lots |
| Authorize material issue | Release an issue from free stock within a released plan |
| Receive inventory | Create a raw lot and confirm its opening location |
| Authorize unlabelled movement | Permit one specific transfer while a label is pending |
| Resolve labeling incidents | Retry or reconcile failed label requests and close incidents |
| Maintain event policies | Define event definitions and [[Notification Rule]]s |
| Confirm dispatch/pickup | Confirm quantity physically leaving a source |
| Confirm receipt/placement | Confirm arrived quantity and exact destination |
| Correct inventory | Investigate discrepancies and post reasoned adjustments |
| Approve production correction | Authorize post-completion or downstream-dependent corrections |
| Report processing | Report actual input, output, damage, remnants and requests |
| Monitor operations | Review progress, queues, shortages and exceptions |
| View all tasks | Read-only global task list; no action rights |
| Demo viewer | Switch role views in the public demo |

## Rules
- Requesting a move, executing it and confirming it are distinct responsibilities.
- There is no universal different-person rule; separation of duties for a site or transfer type is later configuration.
- A nominated person must still hold the role and business authorization; nomination bypasses nothing.
- **Responsibility boundary:** plan production defines intent; verify availability supplies physical candidates; authorize issue releases what may be picked; dispatch and receipt attest opposite ends of one [[Two-Sided Transfer]]; correct inventory fixes discrepancies without changing plans or others' reservations; approve planning exception governs cross-order changes.
- In the public demo, role switching is not authentication.

## Related
- [[Role Switch Presentation]]
- [[Task]]
