---
status: accepted
---
# The demo uses role switching instead of authentication

Visitors act as any fictional role by switching between them, with no accounts or passwords. This is a deliberate deviation for a public portfolio demo: a visitor has to experience the planner, warehouse, operator and supervisor views within about three minutes, and a login would stop most of them at the door. Role switching is presentation, not security; the server still checks that each action is allowed for the selected role.

## Considered options

- **Real accounts with seeded users.** Realistic, but adds sign-in friction and credential handling to a demo whose data is fictional anyway.

## Consequences

- The demo must never hold real data or connect to a real plant.
- Separating visitors from each other (isolated sessions or periodic reset) is required before the demo goes public, and is still an open decision.
- Real authentication is modeled for later and would replace role switching, not sit beside it.
