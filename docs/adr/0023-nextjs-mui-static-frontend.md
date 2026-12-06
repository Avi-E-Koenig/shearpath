---
status: accepted
---
# The web app is a Next.js + MUI static export

The web app is rewritten in Next.js (App Router, TypeScript) with MUI, as a static export that nginx serves. This supersedes the Vue 3 frontend that [design.md](../design.md) proposed. The Vue app worked, but it is a hand-styled page with no component library, no responsive layout and no URL per view. Before the demo is shown widely, the screens need to look and behave like a finished product: dense where planners work, touch-sized where operators and warehouse staff stand, and with a link for every view. The user chose a full rewrite on MUI over restyling the Vue app with Vuetify ([#208](https://github.com/Avi-E-Koenig/shearpath/issues/208)).

## Decision

- **A static export, never a Next.js server.** `next build` with `output: 'export'` writes plain files, and an nginx image serves them, as it served the Vue build. There is no SSR, no route handler and no server component that fetches data: every screen is a client component that reads the api from the browser. The stack's shape stays the same, and so do the cookie sessions, the `Acting-Role` header and the same-origin check ([ADR 0022](0022-self-hosted-accounts-and-sessions.md)).
- **Same-origin with the api.** The proxy serves the app at `/` beside `/api` and `/socket.io`, so the session cookie reaches the api and commands pass its origin check unchanged.
- **Libraries.** MUI v9 (Material UI and its icons, styled with Emotion), MUI X DataGrid (community edition) for the dense tables, and TanStack Query v5 for REST data. Selects are MUI's `NativeSelect` wherever a native select works.
- **Generated API types.** The request and response types come from `apps/api/openapi.json` (openapi-typescript, called through openapi-fetch). They are generated before every typecheck and build, and never written by hand ([ADR 0012](0012-rest-json-api-with-openapi.md)). Refusals stay problem details.
- **One route per view.** `/planner`, `/warehouse`, `/operator`, `/supervisor` and `/admin`, plus the sign-in and account screens (`/sign-in`, `/choose-password`, `/choose-workspace`, `/change-password`). Each route is its own HTML file, and nginx's `try_files` loads it from a deep link. The route picks the acting role: `/<role>` acts as that role when the session holds it, and otherwise goes to the first held role's view; the role switch navigates. The client sends that role in `Acting-Role` on every request but the session's own, so the generated types leave the header out of each call.
- **Built beside the Vue app, then cut over.** The new app is `apps/web-next`. During the port, the proxy served it on a second port (8421) with the same `/api` and `/socket.io`, and `apps/web` took bug fixes only. The cutover serves `web-next` on the main port and deletes `apps/web`, once the whole existing browser suite passes against the new app with its assertions unchanged ([#216](https://github.com/Avi-E-Koenig/shearpath/issues/216)).
- **Dev loop.** `pnpm --filter @shearpath/web-next dev` runs `next dev` with hot reload behind a small dev-only proxy (`apps/web-next/scripts/dev-proxy.ts`, on 127.0.0.1), which sends `/api` and `/socket.io` to the running stack with the browser's Host and Origin unchanged. Next's own rewrites were the first plan, but they rewrite Host, so the api's origin check refused every command and the live socket.

## Considered options

- **Restyle the Vue app with Vuetify.** Less work, and it would also have given the app a component library. The user chose the full rewrite (#208).
- **Next.js with SSR, in its own server container.** It adds a Node service to run and secure, and server-side data fetching would have to carry the session cookie and the acting role through a second hop. Nothing in the app needs it: the data is per-session and live.
- **Vite + React without Next.js.** Also a static build, but Next's file routes and its static export give each view its own file and URL with less wiring.

## Status

Fully implemented: the cutover ([#216](https://github.com/Avi-E-Koenig/shearpath/issues/216)) serves `web-next` on the proxy's one port, and the Vue app and the second port are gone.

## Consequences

- During the port, two apps shared one api and one session cookie. Cookies aren't scoped to a port, so one browser signed in on 8420 was also signed in on 8421.
- Next.js's route announcer is an empty `role=alert` on every page. The browser tests find the app's own alerts through a shared helper that leaves it out (`e2e/tests/alerts.ts`).
- Anything a Next.js server would provide (middleware, server redirects, image optimisation) is unavailable. Redirects happen in the browser.
