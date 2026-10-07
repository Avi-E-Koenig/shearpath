# syntax=docker/dockerfile:1
# The solver-worker image, built from the repository root. Apps run from source through swc
# (ADR 0017). The PackingSolver binary joins this image with #34's solve-flow PR.
FROM node:24-slim
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Dependencies first, keyed on the lockfile alone, so a source change doesn't refetch them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch --prod

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@shearpath/solver-worker..."

USER node
WORKDIR /repo/apps/solver-worker
ENV NODE_ENV=production
CMD ["node", "--import", "@swc-node/register/esm-register", "src/main.ts"]
