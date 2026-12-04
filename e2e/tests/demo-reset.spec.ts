import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';

// The demo reset (ADR 0015) seen from an open tab: `pnpm db:reset dev` retires the workspace the
// tab is on, WorkspaceRetired reaches it live, and it rejoins the new workspace and reloads,
// clean. Its project runs alone, after the others (playwright.config.ts): it retires their workspace.

const repo = fileURLToPath(new URL('../..', import.meta.url));

const foldingId = async (page: Page) =>
  ((await (await page.request.get('/api/v1/production/stations', { headers: { 'Acting-Role': 'operator' } })).json()) as { id: string; code: string }[]).find((s) => s.code === 'folding')!.id;

test('an open tab moves to the new workspace when the demo is reset', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const before = (await (await page.request.get('/api/v1/session')).json()) as { workspaceId: string };
  await page.getByLabel('Role').selectOption('warehouse');
  await page.getByRole('button', { name: 'Record intake' }).click();
  await expect(page.getByRole('region', { name: 'Lots' }).locator('tbody tr').first()).toBeVisible();

  // The operator picks folding; the browser remembers its code, so the new workspace opens at it too.
  await page.getByLabel('Role').selectOption('operator');
  await page.getByLabel('Station', { exact: true }).selectOption('folding');
  await expect(page.getByRole('region', { name: 'Inbox' })).toBeVisible();
  const foldingBefore = await foldingId(page);

  await Promise.all([
    page.waitForEvent('load', { timeout: 60_000 }),
    promisify(execFile)('bash', ['scripts/db-reset.sh', 'dev'], { cwd: repo, env: { ...process.env, SEED_ALLOWED: 'true' } }),
  ]);

  const after = (await (await page.request.get('/api/v1/session')).json()) as { workspaceId: string };
  expect(after.workspaceId).not.toBe(before.workspaceId);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByLabel('Role').selectOption('warehouse');
  await expect(page.getByRole('region', { name: 'Lots' }).locator('tbody tr')).toHaveCount(0);

  const foldingAfter = await foldingId(page);
  expect(foldingAfter).not.toBe(foldingBefore);
  const inbox = page.waitForResponse((response) => response.url().endsWith(`/coordination/inbox?role=operator&stationId=${foldingAfter}`));
  await page.getByLabel('Role').selectOption('operator');
  expect((await inbox).status()).toBe(200);
  await expect(page.getByLabel('Station', { exact: true })).toHaveValue('folding');
  await expect(page.getByRole('region', { name: 'Released jobs' })).toBeVisible();
});
