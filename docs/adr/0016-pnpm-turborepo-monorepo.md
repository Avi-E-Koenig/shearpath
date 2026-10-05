---
status: accepted
---
# The code is one TypeScript monorepo, managed with pnpm workspaces and Turborepo

All application code lives in this repository as a pnpm workspace. Turborepo runs build, test, lint and type-check across packages in dependency order and caches the results. We chose pnpm because it installs fast and enforces strict dependencies, so a package can only import what it declares. We chose Turborepo because it adds caching and ordered task runs with very little configuration. Nx offers more, such as generators and plugins, but its configuration and conventions are more than a project this size needs.

## Layout (detailed in the HLD, [#33](https://github.com/Avi-E-Koenig/shearpath/issues/33))

- `apps/`: deployable services, each with its own Dockerfile: the API (including the WebSocket gateway), the solver worker and the web frontend.
- `packages/`: shared code: one package per bounded context ([GLOSSARY-MAP.md](../../GLOSSARY-MAP.md)), the stock-ledger shared kernel, and the contracts package holding the REST and WebSocket schemas ([ADR 0012](0012-rest-json-api-with-openapi.md), [ADR 0013](0013-websocket-live-updates.md)).
- `spikes/` and `benchmarks/` stay outside the workspace's build graph.

## Rules

- **Node 24 LTS and one pnpm version**, pinned through `packageManager` in the root `package.json` and enabled by Corepack.
- **Package boundaries match context boundaries.** A context package may depend on the shared kernel and the contracts, but never on another context's internals. A lint rule enforces this.
- **Bounded build parallelism.** Turborepo's `--concurrency` is capped, and so are compiler worker counts. An unbounded build once took down this development VM (solver spike, finding 1).
- **One command** builds and tests everything, using the cache. CI runs the same command.

## Considered options

- **pnpm workspaces only.** Simplest, but no caching or dependency-aware task ordering, so CI slows down as the repo grows.
- **Nx.** Strong tooling, but heavier than needed.
- **npm or Yarn workspaces.** Workable, but looser dependency isolation than pnpm.

## Consequences

- Each app's Docker image is built from the monorepo with `pnpm deploy` or `turbo prune`, so an image contains only what that app needs.
- Adding a context means adding a package, and the boundary rule applies automatically.
