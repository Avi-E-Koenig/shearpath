import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// The demo reset (ADR 0015) seen from an open tab: `pnpm db:reset dev` retires the workspace the
// tab is on, WorkspaceRetired reaches it live, and it rejoins the new workspace and reloads,
// clean. `test:e2e` runs it alone, after the others: it retires the workspace they use.

const repo = fileURLToPath(new URL('../..', import.meta.url));

test('an open tab moves to the new workspace when the demo is reset', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const before = (await (await page.request.get('/api/v1/session')).json()) as { workspaceId: string };
  await page.getByLabel('Role').selectOption('warehouse');
  await page.getByRole('button', { name: 'Record intake' }).click();
  await expect(page.getByRole('region', { name: 'Lots' }).locator('tbody tr').first()).toBeVisible();

  const reloaded = page.waitForEvent('load', { timeout: 60_000 });
  execFileSync('bash', ['scripts/db-reset.sh', 'dev'], { cwd: repo, env: { ...process.env, SEED_ALLOWED: 'true' }, stdio: 'pipe' });
  await reloaded;

  const after = (await (await page.request.get('/api/v1/session')).json()) as { workspaceId: string };
  expect(after.workspaceId).not.toBe(before.workspaceId);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByLabel('Role').selectOption('warehouse');
  await expect(page.getByRole('region', { name: 'Lots' }).locator('tbody tr')).toHaveCount(0);
});
