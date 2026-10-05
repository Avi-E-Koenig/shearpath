---
status: accepted
---
# Live updates reach the browser over Socket.IO on WebSockets, fed by the outbox

The browser holds one Socket.IO connection, WebSocket transport only, to a gateway in the API. It subscribes to topics, for example `stock`, `job:<id>`, `work-order:<id>`, and receives events as they are committed. Changes still go through the REST commands ([ADR 0012](0012-rest-json-api-with-openapi.md)). We chose a two-way socket over server-sent events because the product will likely need two-way real-time features later, such as chat between roles or operators messaging planners, and building that channel now avoids adding a second transport then. Release A only uses the server-to-browser direction.

We use Socket.IO (through NestJS's gateway, [ADR 0017](0017-nestjs-backend-framework.md)) rather than plain WebSockets because it is the established choice in NestJS, and its rooms and cross-replica adapter come ready-made. *Amended 2026-10-05: this record first chose plain WebSockets.*

## How it works

- **Source of truth.** Events come only from the transactional outbox ([ADR 0006](0006-transactional-outbox.md)), so a client never sees a change that didn't commit. Each event carries its publication number (`publication_seq`), assigned by the outbox publisher after commit, so no event can appear behind a number a client has already seen.
- **One sender.** The outbox publisher in `events`, which already runs alone under an advisory lock, emits each newly numbered event to its workspace-and-topic room through `@socket.io/postgres-emitter`. The `@socket.io/postgres-adapter` delivers it to clients on every `api` replica. The `api` replicas never read the outbox for live delivery, so each event is sent once.
- **WebSocket only.** Client and server set `transports: ['websocket']`. With no HTTP long-polling, the proxy needs no sticky sessions across `api` replicas.
- **Resume after a drop.** On reconnect, the client sends the last publication number it applied for each topic, and the gateway replays everything newer from the outbox before the client goes live. This survives server restarts, unlike Socket.IO's in-memory connection state recovery, which we don't use. Replay and live events can overlap, so the client ignores any event at or below the last number it applied. If the gap is too old to replay, the client is told to re-query.
- **Message protocol.** A small typed envelope, `{ topic, seq, type, payload }` (`seq` is the publication number), with schemas defined in TypeScript like the REST API.
- **Who sees what.** Rooms are scoped by workspace and topic, and joining one is checked against the current demo role ([ADR 0007](0007-demo-role-switching.md)), so a station only gets topics its role may see.

## Considered options

- **Plain WebSockets** (`@nestjs/platform-ws`). Smaller protocol and a plain browser client, but rooms and cross-replica delivery would be ours to build.
- **Socket.IO with long-polling fallback.** Works through more networks, but needs sticky sessions at the proxy.
- **Every `api` replica reading the outbox.** No adapter needed, but with the adapter it would deliver each event once per replica.
- **Server-sent events.** Simpler for one-way updates, with built-in resume (`Last-Event-ID`), but no browser-to-server channel for future features.
- **Short polling.** Simplest, but laggy and wasteful, and it loses event order between polls.

## Consequences

- One connection per browser tab. The gateway runs in the API process and scales with API replicas.
- The browser uses the Socket.IO client, not the bare `WebSocket` API.
- The proxy must allow WebSocket upgrades and long-lived connections on `/socket.io/`.
- Commands can move onto the socket later if a feature needs low latency, with the same idempotency and validation rules as REST.
