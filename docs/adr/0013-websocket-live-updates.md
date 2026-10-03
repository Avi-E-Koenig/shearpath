---
status: accepted
---
# Live updates reach the browser over WebSockets, fed by the outbox

The browser holds one WebSocket connection to a gateway in the API. It subscribes to topics, for example `stock`, `job:<id>`, `work-order:<id>`, and receives events as they are committed. Changes still go through the REST commands ([ADR 0012](0012-rest-json-api-with-openapi.md)). We chose WebSockets over server-sent events because the product will likely need two-way real-time features later, such as chat between roles or operators messaging planners, and building that channel now avoids adding a second transport then. Release A only uses the server-to-browser direction.

## How it works

- **Source of truth.** Events come only from the transactional outbox ([ADR 0006](0006-transactional-outbox.md)), so a client never sees a change that didn't commit. Each event carries its publication number (`publication_seq`), assigned by the dispatcher after commit, so no event can appear behind a number a client has already seen.
- **Resume after a drop.** On reconnect, the client sends the last publication number it saw for each topic, and the gateway replays everything newer before switching to live. A dropped connection loses nothing. If the gap is too old to replay, the client is told to re-query.
- **Getting events to the gateway.** Each API replica's gateway is woken by PostgreSQL `LISTEN/NOTIFY` when events are published, and reads them from the outbox table in publication order. No message broker is needed, which keeps the host deferred ([ADR 0008](0008-docker-everywhere-host-deferred.md)).
- **Message protocol.** A small typed envelope, `{ topic, seq, type, payload }` (`seq` is the publication number), with schemas defined in TypeScript like the REST API.
- **Who sees what.** A subscription is checked against the current demo role ([ADR 0007](0007-demo-role-switching.md)), so a station only gets topics its role may see.
- **Keepalive.** The server sends pings, and the client reconnects with backoff.

## Considered options

- **Server-sent events.** Simpler for one-way updates, with built-in resume (`Last-Event-ID`), but no browser-to-server channel for future features.
- **Short polling.** Simplest, but laggy and wasteful, and it loses event order between polls.

## Consequences

- One connection per browser tab. The gateway runs in the API process and scales with API replicas.
- Reverse proxies in front of the stack must allow WebSocket upgrades and long-lived connections. That is standard, but worth noting when a host is chosen.
- Commands can move onto the socket later if a feature needs low latency, with the same idempotency and validation rules as REST.
