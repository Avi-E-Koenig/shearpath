# syntax=docker/dockerfile:1
# The api image, built from the repository root. It runs two commands: `api` (the default) and
# `events` (Compose overrides the command). Apps run from source through swc (ADR 0017).
FROM node:24-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Dependencies first, keyed on the lockfile alone, so a source change doesn't refetch them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch --prod

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@shearpath/api..."
# The fetch above holds every workspace's dependencies; keep only the api's (#258).
RUN node scripts/docker/prune-virtual-store.ts /repo apps/api

# Only the repository with the api's dependencies: no package manager and none of its caches.
FROM node:24-slim
COPY --from=build /repo /repo
USER node
WORKDIR /repo/apps/api
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "--import", "@swc-node/register/esm-register", "src/main.ts"]
