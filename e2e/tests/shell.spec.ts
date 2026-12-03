import { expect, test } from '@playwright/test';

test('the web shell loads through the proxy and reaches the API', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Shearpath' })).toBeVisible();
  await expect(page.getByText('API: ok')).toBeVisible();
});

test('the role switch offers every role', async ({ page }) => {
  await page.goto('/');

  const roleSwitch = page.getByLabel('Role');
  await expect(roleSwitch.locator('option')).toHaveText(['planner', 'warehouse', 'operator', 'supervisor']);
});

test('demo mode needs no sign-in: no sign-in page and no sign-out (ADR 0022)', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByLabel('Role')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});
