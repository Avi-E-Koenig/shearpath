---
type: concept
subsystem: [events, production]
status: accepted
release: B
sources: ["[[Persona Interview]]"]
updated: 2026-09-29
---
# Help Request

A station operator's way to ask for instructions or help without leaving the machine. It is a [[Task]] routed to the role that can answer, with the station's context attached automatically.

## Raising one
- The operator picks a **category**, adds a short message, and says whether **work is stopped**.
- The station, current job, order and handling unit are attached automatically.
- Raising it emits a `help.requested` [[Domain Event]].

| Category | Routed to (seeded, editable) |
|---|---|
| Instructions or plan question | Plan production |
| Material (missing, wrong, short) | Verify material availability |
| Machine or tooling | Monitor operations |
| Quality concern | Monitor operations |
| Other | Monitor operations |

## Rules
- Routing is a seeded [[Notification Rule]], editable by the maintainer. Timing is always immediate.
- **Work stopped** puts the request at the top of the responder's inbox and escalates to monitor operations if it stays unclaimed past a threshold.
- A responder claims it like any task, then answers in its thread and/or takes a business action.
- The operator sees its status at the station: sent, claimed by whom, answered.
- It resolves when the operator confirms the answer helped, or automatically when a linked business action completes (for example acknowledging a plan revision).
- **A help request is communication, not authority.** An answer never changes stock, plans or reservations by itself; changes go through the normal business actions.
- The supervisor view lists open help requests by station and waiting time.
- Specific requests that already have their own flow (replacement material, resume approval, remnant pickup) keep it; a help request can link to one.

## Related
- [[Personas]]
- [[Operator Help Requests]]
