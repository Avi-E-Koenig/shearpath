---
type: concept
subsystem: [labeling]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# Label Outage Handling

What happens when an [[External Label]] request times out or fails.

## Rules
- **Raw stock:** the authorize-unlabelled-movement role may permit one specific proposed transfer using an alternate internal identifier. Approval binds to that transfer only; the next move asks again.
- **Station output:** the report-processing operator decides per affected movement to hold, or proceed with a reliable temporary identifier tied to the internal ID. If no safe temporary identifier can travel with the object, the movement stays blocked.
- Each decision records actor, reason, quantity, source, destination and label request status. Dispatch and receipt are still confirmed separately.
- A failure emits a durable event and **immediately routes one incident task** to the resolve-labeling-incidents role, with a warning on the affected lot or group and transfer. Automatic retries group under one incident rather than one alert each.
- The incident closes only when the internal mapping and physical labeling state are verified. The resolver can retry, check whether the provider already issued a label, and reconcile late responses.
- Whether and when the planner is alerted is maintainer configuration; the planner sees resulting blocks through the order timeline.

## Related
- [[Task]]
- [[First Exception Script]]
