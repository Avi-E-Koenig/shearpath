---
status: accepted
---
# The API is versioned REST/JSON, with schemas defined once in TypeScript and published as OpenAPI

Clients talk to the API over HTTP with JSON. Changes are **commands** (`POST /api/v1/<context>/<command>`, for example `POST /api/v1/inventory/reservations`). Reads are **queries** (`GET /api/v1/<context>/<resource>`). Each request and response schema is defined once in TypeScript as a runtime-validated schema (for example zod). The server validates against it, and an OpenAPI spec and a typed client for the frontend are generated from it. We chose this over tRPC because order import and other outside systems need a public, language-neutral contract, and tRPC would mean a second API later. We chose it over GraphQL because stock changes are commands, not graph queries, and the extra machinery buys nothing in release A.

## Rules

- **Versioning.** The version is in the path (`/api/v1`). Additive changes stay in the version. Breaking changes get a new version, served alongside the old one until clients move ([Contract Evolution](<../../vault/concepts/Contract Evolution.md>)).
- **Idempotency.** Every command takes an idempotency key, for example an `Idempotency-Key` header. A retry with the same key and body returns the original result, and a different body is rejected ([ADR 0011](0011-serializable-stock-commands.md)).
- **Errors** use one shape across the API (RFC 9457 problem details), with stable, machine-readable error codes for domain rules such as "insufficient free stock" or "reservation already released".
- **Long work is asynchronous.** Commands that start long work, such as a solve ([ADR 0010](0010-solver-workers-with-postgres-queue.md)), return `202 Accepted` with a job id. The result arrives as an event and can be queried.
- **One schema, three uses.** Validation, OpenAPI and the client are generated from the same definitions, and CI fails if the published spec drifts from them.

## Considered options

- **tRPC.** Fastest TypeScript iteration and no schema step, but TypeScript-only and not a public contract.
- **GraphQL.** Flexible reads, but heavy for command-style writes and unnecessary at this scale.
- **Hand-written OpenAPI first, with code generated from it.** Language-neutral, but YAML becomes the source of truth and drifts from the code more easily.

## Consequences

- The frontend uses the generated client, and never hand-writes request types.
- External integrations get the same OpenAPI spec as the frontend.
- How live updates reach the browser is a separate decision.
