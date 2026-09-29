---
type: decision
subsystem: [labeling]
status: accepted
release: later
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]"]
updated: 2026-09-29
---
# External Labeling Service

- **Decision:** An external labeling service issues every required scannable label (raw lots, units, groups, remnants) over API. Internal IDs stay stable; a provider label is a versioned scan alias; supplier references are separate. One typed adapter maps labels to internal IDs.
- **Original decisions:** 74, 78
- **Date:** 2026-09-29
- **Rationale:** Label ownership sits outside the app, as in real plants.
- **Affects:** [[External Label]]
- **Revisit when:** integrating a real provider.
