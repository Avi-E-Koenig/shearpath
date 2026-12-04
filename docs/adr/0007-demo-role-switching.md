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
- Real authentication is modeled for later and would replace role switching, not sit beside it. *Amended 2026-12-03 (#37): in prod it replaces role switching; staging keeps role switching as demo mode ([ADR 0022](0022-self-hosted-accounts-and-sessions.md)).* *Amended 2026-12-03 ([#178](https://github.com/Avi-E-Koenig/shearpath/issues/178)): every request names its role in the `Acting-Role` header, and the server refuses a role the session doesn't hold or the endpoint doesn't allow. A demo session holds all four business roles, so switching works as before; it is still not security in demo mode, because any visitor gets all four.*
