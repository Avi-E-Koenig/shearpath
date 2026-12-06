// Route = acting role on web-next (#210, #208), in demo mode: each view has its own URL, the URL
// picks the role, the role switch navigates, and a view the session can't use sends it to its
// first held role's view. Each test opens its own browser context, so its own demo session.
import { expect, test } from '@playwright/test';

test('/ opens the first role’s view, and the role switch moves to each role’s URL without a reload', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/planner$/);
  const role = page.getByRole('combobox', { name: 'Role' });
  await expect(role).toHaveValue('planner');
  await expect(page.getByTestId('live-status')).toHaveText('live');

  let reloaded = false;
  page.on('load', () => (reloaded = true));
  for (const [name, path] of [['warehouse', '/warehouse'], ['operator', '/operator'], ['supervisor', '/supervisor'], ['planner', '/planner']] as const) {
    await role.selectOption(name);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    // Each view shows its first section.
    const first = { planner: 'Orders', warehouse: 'Intake', operator: 'Your station', supervisor: 'Open tasks' }[name];
    await expect(page.getByRole('region', { name: first })).toBeVisible();
    await expect(role).toHaveValue(name);
  }
  // One page and one live client throughout.
  expect(reloaded).toBe(false);
  await expect(page.getByTestId('live-status')).toHaveText('live');
});

test('a deep link acts in its role, and one the session can’t use goes to its first role’s view', async ({ page }) => {
  await page.goto('/operator');
  await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('operator');
  await expect(page.getByRole('region', { name: 'Your station' })).toBeVisible();

  // A demo session holds the four business roles, not the administrator's.
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/planner$/);
  await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
  await expect(page.getByRole('combobox', { name: 'Role' }).locator('option')).toHaveText(['planner', 'warehouse', 'operator', 'supervisor']);
});

test('a path that is no screen gets the not-found page', async ({ page }) => {
  const response = await page.goto('/no-such-screen');
  expect(response?.status()).toBe(404);
});
