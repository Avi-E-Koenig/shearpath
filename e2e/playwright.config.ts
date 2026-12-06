// Browser tests against a running Compose stack (#84). They need the stack, so they stay out of
// `pnpm check`: start it with `pnpm stack:smoke`, then run `pnpm test:e2e`.
import { defineConfig, devices } from '@playwright/test';

// The proxy binds 127.0.0.1 only (docker-compose.yml), so the default avoids `localhost`
// resolving to ::1 first.
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${process.env.PROXY_PORT ?? '8420'}`;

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
  // Chromium only for now; other browsers are out of scope (#84). Every spec runs against the one
  // web app, web-next (ADR 0023): the specs from the Vue app's time and the per-view specs in
  // tests/next/ from its port (#208), unchanged since the cutover (#216). The demo reset retires the
  // workspace every other test uses, so its project runs alone, after the others: `pnpm test:e2e`
  // (scripts/e2e-demo.sh) runs it even when a spec fails. (A project dependency would also run the
  // other project's @prod and @live specs: dependencies ignore --grep.)
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /demo-reset/ },
    { name: 'reset', use: { ...devices['Desktop Chrome'] }, testMatch: /demo-reset/, dependencies: ['chromium'] },
  ],
});
