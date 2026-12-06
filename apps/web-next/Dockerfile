# syntax=docker/dockerfile:1
# The web-next image, built from the repository root: the Next.js static export (ADR 0023),
# served by nginx. No Next.js server runs.
FROM node:24-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "@shearpath/web-next..."
# The API types come from apps/api/openapi.json, generated before the build.
RUN pnpm --filter @shearpath/web-next generate && pnpm --filter @shearpath/web-next build

FROM nginx:1.29
COPY apps/web-next/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web-next/out /usr/share/nginx/html
