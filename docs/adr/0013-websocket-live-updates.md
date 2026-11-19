---
status: accepted
---
# Live updates reach the browser over Socket.IO on WebSockets, fed by the outbox

The browser holds one Socket.IO connection, WebSocket transport only, to a gateway in the API. It subscribes to topics, for example `stock`, `job:<id>`, `work-order:<id>`, and receives events as they are committed. Changes still go through the REST commands ([ADR 0012](0012-rest-json-api-with-openapi.md)). We chose a two-way socket over server-sent events because the product will likely need two-way real-time features later, such as chat between roles or operators messaging planners, and building that channel now avoids adding a second transport then. Release A only uses the server-to-browser direction.

We use Socket.IO (through NestJS's gateway, [ADR 0017](0017-nestjs-backend-framework.md)) rather than plain WebSockets because it is the established choice in NestJS, and its rooms and cross-replica adapter come ready-made. *Amended 2026-10-05: this record first chose plain WebSockets.*

## How it works

- **Source of truth.** Events come only from the transactional outbox ([ADR 0006](0006-transactional-outbox.md)), so a client never sees a change that didn't commit. Each event carries its publication number (`publication_seq`), assigned by the outbox publisher after commit, so no event can appear behind a number a client has already seen.
- **One sender, retried.** Numbering and sending are separate steps. The outbox publisher in `events` numbers events. A separate **live-delivery consumer**, also in `events` and with its own checkpoint, emits each numbered event in `publication_seq` order to its workspace-and-topic room by sending the `@socket.io/postgres-adapter`'s broadcast message with its own `pg_notify`, and the adapter delivers it to clients on every `api` replica. The emit and the checkpoint commit together (*amended 2026-11-18*, see *The sender*), so a crash before the commit sends nothing and the event goes out on the next pass. These are retried emit attempts, not a guarantee that every browser received every packet: clients drop duplicates, and anything a browser missed comes back through replay. The `api` replicas never read the outbox for live delivery.
- **WebSocket only.** Client and server set `transports: ['websocket']`. With no HTTP long-polling, the proxy needs no sticky sessions across `api` replicas.
- **Resume after a drop, in a fixed order.** The client keeps an applied cursor per topic, the last `publication_seq` it applied, and advances it only when it applies an event. To subscribe or resume, the client (1) joins the room and starts **buffering** live events, then (2) the gateway fixes a **boundary**, the highest `publication_seq` at that moment, (3) replays from the outbox everything after the client's cursor up to the boundary, and (4) the client applies the buffered events above the boundary in order and switches to live with no gap. Joining before fixing the boundary matters: the other way round, an event committed in between would be neither replayed nor buffered. Any event at or below the cursor is a duplicate and is dropped. This survives server restarts, unlike Socket.IO's in-memory connection state recovery, which we don't use. If the gap holds more events than one replay returns, or the cursor is above the boundary (a cursor from before a reset), the client is told to re-query.
- **Losing the adapter.** If an `api` replica loses its adapter connection while browser sockets stay connected, those sockets could miss events and then apply a later one past the gap. So the replica disconnects its sockets **as soon as** the loss is detected, not after recovery. A server-side disconnect (`io server disconnect`) does not reconnect on its own, so the client handles that reason explicitly: it reconnects and resumes through replay before accepting live events.
- **Message protocol.** A small typed envelope, `{ topic, seq, type, version, payload }` (`seq` is the publication number, `version` the payload's schema version), with schemas defined in TypeScript like the REST API (`LiveEnvelope` and `liveTopics` in `contracts`). *Amended 2026-11-18 (#34): `version` added, so a client can parse old and new payloads.*
- **Who sees what.** Rooms are scoped by workspace and topic, and joining one is checked against the current demo role ([ADR 0007](0007-demo-role-switching.md)), so a station only gets topics its role may see.

## The sender

*Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`).* This record first named `@socket.io/postgres-emitter` as the sender. The discovery spike found two problems with it. Its latest release (0.1.1) doesn't speak the protocol of adapter 0.4.0 or 0.5.0, so every emit is silently dropped; only adapter 0.3.1, from February 2023, works with it. And its `emit()` neither returns nor reports the `NOTIFY`, so the checkpoint couldn't wait for a confirmed emit. Instead, `events` sends the current adapter's broadcast message itself: a small sender in `platform` that awaits each `NOTIFY`, on one connection so order holds, with a test against the adapter that fails if the format drifts. *Amended 2026-11-18 (#34):* the sender runs each `pg_notify` inside the transaction that advances the checkpoint. PostgreSQL delivers a transaction's notifications only at commit, in the order sent, so an event goes out exactly when the checkpoint moves past it: a crash before the commit sends nothing and the next pass sends it, which also covers "after the emit, before the checkpoint commits". Payloads stay under PostgreSQL's 8 kB `NOTIFY` limit; a larger one fails loudly instead of being parked in an attachments table: delivery commits the events before it, then stops at it, and the events health check fails, until an operator moves the checkpoint onto it ([runbook](../runbooks/live-delivery.md)); browsers get it by replay. Each event's topics are stored with it when it is recorded, so live delivery and replay agree. The adapter still parks its own large payloads there and cleans it up every 30 seconds, so that table and its grants exist.

The gateway fixes the workspace in Socket.IO connection middleware, from the session ([ADR 0015](0015-workspace-scoped-data.md)). A refused connection gets a `connect_error`, which the client doesn't retry. The client resumes on every reconnection, whatever caused it, one resume at a time, and buffers from the moment a resume starts.

## Considered options

- **Plain WebSockets** (`@nestjs/platform-ws`). Smaller protocol and a plain browser client, but rooms and cross-replica delivery would be ours to build.
- **Socket.IO with long-polling fallback.** Works through more networks, but needs sticky sessions at the proxy.
- **`@socket.io/postgres-emitter`.** The official sender, but incompatible with current adapters and unable to confirm an emit (see *The sender*). Pinning adapter 0.3.1 with it was rejected as an old pin with a shim on top.
- **Every `api` replica reading the outbox.** No adapter needed, but with the adapter it would deliver each event once per replica.
- **Server-sent events.** Simpler for one-way updates, with built-in resume (`Last-Event-ID`), but no browser-to-server channel for future features.
- **Short polling.** Simplest, but laggy and wasteful, and it loses event order between polls.

## Consequences

- Tests cover an event arriving during replay, an event arriving during subscription setup, a crash before the emit, a crash after the emit but before the checkpoint commits, and adapter loss while browser sockets stay connected.
- One connection per browser tab. The gateway runs in the API process and scales with API replicas.
- The browser uses the Socket.IO client, not the bare `WebSocket` API.
- The proxy must allow WebSocket upgrades and long-lived connections on `/socket.io/`.
- Commands can move onto the socket later if a feature needs low latency, with the same idempotency and validation rules as REST.
