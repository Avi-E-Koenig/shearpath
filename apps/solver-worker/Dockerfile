# syntax=docker/dockerfile:1
# The solver-worker image, built from the repository root. Apps run from source through swc
# (ADR 0017). The PackingSolver binary is copied from the pinned solver image (solver/Dockerfile,
# published to GHCR by the solver-image workflow), so this build compiles no C++. That image is
# private: run `docker login ghcr.io` with a token that has read:packages before building.
# checks/solver-pin.test.ts keeps SOLVER_COMMIT equal to solver/Dockerfile's pin.
ARG SOLVER_COMMIT=43e3071eb34a06451f9823452b581f77d537359e
FROM ghcr.io/avi-e-koenig/shearpath-solver:${SOLVER_COMMIT} AS solver

FROM node:24-trixie-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Dependencies first, keyed on the lockfile alone, so a source change doesn't refetch them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch --prod

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@shearpath/solver-worker..."
# The fetch above holds every workspace's dependencies; keep only the worker's (#258).
RUN node scripts/docker/prune-virtual-store.ts /repo apps/solver-worker

# trixie, as the solver image, so the binary finds the C and C++ runtimes it was built against.
# Only the repository with the worker's dependencies: no package manager and none of its caches.
FROM node:24-trixie-slim
ARG SOLVER_COMMIT
COPY --from=solver /usr/local/bin/packingsolver_rectangleguillotine /usr/local/bin/
# Fails the build if the binary needs a library this image lacks.
RUN ! ldd /usr/local/bin/packingsolver_rectangleguillotine | grep 'not found'
# Recorded with every candidate the worker saves (Solver Version Pin).
ENV SOLVER_COMMIT=${SOLVER_COMMIT}
COPY --from=build /repo /repo

USER node
WORKDIR /repo/apps/solver-worker
ENV NODE_ENV=production
CMD ["node", "--import", "@swc-node/register/esm-register", "src/main.ts"]
