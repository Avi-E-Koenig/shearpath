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

A discovery spike (`spikes/nest-discovery/`) proved these integrations end to end before the walking skeleton. Its findings amended this record (below).

## Settled by the spike

*Amended 2026-10-05, from the NestJS discovery spike ([#38](https://github.com/Avi-E-Koenig/shearpath/issues/38), `spikes/nest-discovery/`).*

- **NestJS 12**, which ships as ESM only. Relative imports carry explicit `.ts` extensions. nestjs-zod 5.5 declares peers only up to NestJS 11 but works on 12; watch its releases.
- **Tests run on Vitest's own transform.** Vitest 5 runs on Vite 8, whose Oxc transform emits the decorator metadata NestJS injection needs, so `unplugin-swc` is not used. The apps themselves run through swc (`@swc-node/register`), because Node's own type stripping can't run decorators.
- **Packages use erasable TypeScript syntax only** (`erasableSyntaxOnly`): no parameter properties or enums. Command-line tools run package code under Node's own type stripping, which rejects them.
- **OpenAPI component names come from the DTO class names**, which therefore drop the `Dto` suffix. A root `.meta({ id })` on a zod schema breaks nestjs-zod's `cleanupOpenApiDoc`.

## Considered options

- **Fastify or Hono.** Lighter and faster, with good zod support, but less established for a large modular backend, so we would have to assemble the structure NestJS already provides.
- **NestJS modules inside the context packages.** Less wiring, but it ties the domain to the framework and makes unit tests need a NestJS testing module.
- **class-validator DTOs with `@nestjs/swagger`.** NestJS's default path, but it would replace the shared zod contracts.

## Consequences

- Swapping the framework later only touches `apps/`.
- Tests need decorator metadata. Vitest provides it without a plugin (see above); Jest was not needed.
