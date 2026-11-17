import { expect, test } from '@playwright/test';

test('the web shell loads through the proxy and reaches the API', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Shearpath' })).toBeVisible();
  await expect(page.getByText('API: deliberately-broken')).toBeVisible();
});

test('the role switch offers every role', async ({ page }) => {
  await page.goto('/');

  const roleSwitch = page.getByLabel('Role');
  await expect(roleSwitch.locator('option')).toHaveText(['planner', 'warehouse', 'operator', 'supervisor']);
});
