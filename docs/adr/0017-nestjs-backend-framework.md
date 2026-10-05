---
status: accepted
---
# The backend runs on NestJS, with the domain kept framework-free

`api`, `events` and `solver-worker` are NestJS applications: `api` runs HTTP on the default Express adapter, and the other two run as standalone application contexts that share its configuration, logging and database providers. We chose NestJS over lighter frameworks because it is the more battle-tested and established choice for a long-lived TypeScript backend, and its modules and dependency injection map naturally onto the bounded contexts and units of work.

NestJS stays in `apps/`. The context packages' `domain/` and `application/` layers are plain TypeScript, and each app wires a package in through one thin NestJS module per context. A lint rule forbids `@nestjs/*` imports in `packages/`, next to the boundary rules from [ADR 0016](0016-pnpm-turborepo-monorepo.md).

## How it fits the earlier decisions

- **Contracts stay zod** ([ADR 0012](0012-rest-json-api-with-openapi.md)): validation and OpenAPI come from the shared schemas through nestjs-zod, not from class-validator DTOs, so `web` and `api` use one schema.
- **Live updates use Socket.IO** through NestJS gateways ([ADR 0013](0013-websocket-live-updates.md)).
- **Data access is raw SQL** behind NestJS providers ([ADR 0018](0018-raw-sql-with-postgres-js.md)).

A discovery spike (`spikes/nest-discovery/`) proves these integrations end to end before the walking skeleton. Its findings may amend this record.

## Considered options

- **Fastify or Hono.** Lighter and faster, with good zod support, but less established for a large modular backend, so we would have to assemble the structure NestJS already provides.
- **NestJS modules inside the context packages.** Less wiring, but it ties the domain to the framework and makes unit tests need a NestJS testing module.
- **class-validator DTOs with `@nestjs/swagger`.** NestJS's default path, but it would replace the shared zod contracts.

## Consequences

- Swapping the framework later only touches `apps/`.
- Tests need decorator metadata. The spike checks Vitest with `unplugin-swc` and falls back to Jest if that fails.
