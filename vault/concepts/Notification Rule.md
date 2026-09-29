---
type: concept
subsystem: [events]
status: accepted
release: B
sources: ["[[Original Draft PRD]]", "[[Technical Specification]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Notification Rule

Maintainer-owned routing from [[Domain Event]]s to people. A rule matches an event plus optional conditions (severity, site, order, quantity, elapsed time, relationship to recipient) and maps to recipients by role, assignment or relationship, such as "the order's planner".

The maintainer chooses channel, timing (immediate, delayed, digest), escalation, and acknowledgment behavior. The maintainer may also define derived events from a validated condition vocabulary.

## Rules
- **Lifecycle:** draft → preview against sample or historical events → activate a numbered version → pause or retire. A preview never creates a real business event.
- Past delivery decisions keep the rule version and recipients used at the time.
- Conditions use a typed builder or validated vocabulary, never arbitrary code.
- An event processor evaluates rules idempotently, deduplicating by event, rule version, recipient and action. It creates **notification intents** and **action tasks**, stored separately from events and from delivery state.
- Delivery adapters implement a `deliver(intent)` contract later. The first demo has none; an intent for a missing channel sits in an explicit pending/unsupported state rather than claiming delivery.
- Delivery failure never rolls back a business fact.
- An event is recorded even when nobody is notified. Disabling a notification can't bypass an approval or unblock stock.
- The system flags rules with no eligible recipient, loops, or excessive alerts, and audits routing changes.

## Timing classes
Immediate for work-blocking damage, stock or reservation conflict, and transfer discrepancy; on state change for routine arrival and release; threshold-based for long transits and cases awaiting assessment; digest for completed activity.

## Seed policies (editable, to validate)
Damage report → inventory investigation plus planner alert. Verified shortfall → planner update. Replacement arrival → station notice. Remnant pickup request → collection task. Surplus → planner disposition task. Label failure → resolve-labeling-incidents task. Plan revision released → acknowledgment task and banner at each affected station, notice to the warehouse for changed issue requests ([[Plan Revision Floor Notification]]). Help requested → task for the role mapped to its category ([[Help Request]]). Revised import for an in-production order → immediate planner alert, before approval ([[Order Import]]). Unclaimed tasks may escalate after a threshold.

## Related
- [[Event and Notification Layer]]
