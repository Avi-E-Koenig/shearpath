---
type: concept
subsystem: [events]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Domain and Workflows]]", "[[Technical Specification]]"]
updated: 2026-09-29
---
# Task

An action someone must take, created by a [[Notification Rule]] from a [[Domain Event]]. Task state is separate from event history and from notification delivery.

States: open, claimed, released, takeover requested / accepted / declined / withdrawn, resolved, dismissed.

## Inbox
A role-scoped in-app inbox lists tasks actionable by the viewer's roles or addressed to them by name. Each row shows the triggering event, required action, related order, lot or transfer, age, owner or eligible role, and status.

## Rules
- **Atomic claim:** an eligible role holder claims an open task before acting, using a conditional open → claimed update with a version check. Exactly one competing claim wins; the loser sees the current owner.
- Action endpoints check claim ownership **and** business authorization, and recheck business state in the same transaction as the effect.
- Completing the linked business action resolves the task automatically. Manual dismissal needs a reason and can't replace a mandatory approval or clear a physical hold.
- Handoff between people: [[Task Handoff]].
- Operators raise their own tasks through [[Help Request]]s.
- **Visibility:** every signed-in user can view task activity and ownership history through the related case. Each append-only activity record has actor, time, old and new status or owner, and reason.
- Global discovery of all open and claimed tasks needs the read-only `view all tasks` role ([[Functional Role]]). Visibility never grants action rights.
- The demo seeds fictional users and shows open, claimed and resolved tasks.

## Related
- [[Task Claims and Handoff]]
