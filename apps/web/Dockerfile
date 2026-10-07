# syntax=docker/dockerfile:1
# The web image, built from the repository root: the static Vue build, served by nginx.
FROM node:24-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "@shearpath/web..."
RUN pnpm --filter @shearpath/web build

FROM nginx:1.29
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
