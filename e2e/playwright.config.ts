// Browser tests against a running Compose stack (#84). They need the stack, so they stay out of
// `pnpm check`: start it with `pnpm stack:smoke`, then run `pnpm test:e2e`.
import { defineConfig, devices } from '@playwright/test';

// The proxy binds 127.0.0.1 only (docker-compose.yml), so the default avoids `localhost`
// resolving to ::1 first.
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${process.env.PROXY_PORT ?? '8420'}`;
// web-next (ADR 0023) on its own port until the cutover (#216): the specs in tests/next/ run there,
// and so does each existing spec once the screens it covers are ported (#208), unchanged.
const nextBaseURL = process.env.E2E_NEXT_BASE_URL ?? `http://127.0.0.1:${process.env.PROXY_NEXT_PORT ?? '8421'}`;

export default defineConfig({
  testDir: 'tests',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Chromium only for now; other browsers are out of scope (#84). The demo reset retires the
  // workspace every other test uses, so its project runs alone, after the others.
  // The demo workspace is shared too, and the demo story revises the latest O-101 in it, so
  // `pnpm test:e2e` (scripts/e2e-demo.sh) runs the Vue app's specs and then web-next's, which import
  // orders as well (#211), never side by side, and the reset after them even when one fails. (A project dependency would also run the other project's
  // @prod and @live specs: dependencies ignore --grep.)
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: [/demo-reset/, /next\//] },
    { name: 'next', use: { ...devices['Desktop Chrome'], baseURL: nextBaseURL }, testMatch: [/next\/.*\.spec\.ts/, /\/(shell|sign-in|admin)\.spec\.ts$/] },
    { name: 'reset', use: { ...devices['Desktop Chrome'] }, testMatch: /demo-reset/, dependencies: ['chromium'] },
  ],
});
