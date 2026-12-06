// The Admin view in prod mode (#185): an administrator creates an account, changes its roles,
// resets its password and removes it, while the member's own browser sees its sessions end. Run
// against a stack out of demo mode, with an administrator of a workspace, by `pnpm test:e2e:prod`,
// which sets that up (scripts/e2e-prod.sh). Against an administrator of your own instead:
//   DEMO_MODE=false docker compose up -d --force-recreate --wait api
//   E2E_ADMIN_USERNAME=… E2E_ADMIN_PASSWORD=… [E2E_ADMIN_WORKSPACE=…] pnpm --filter @shearpath/e2e test:e2e:prod
// The accounts it creates stay (removing a member keeps the account): each run's are new.
import { type Browser, expect, type Page, test } from '@playwright/test';
import { reloadingAfter } from './reloads.ts';

const admin = {
  username: process.env.E2E_ADMIN_USERNAME ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
  workspace: process.env.E2E_ADMIN_WORKSPACE,
};

async function signIn(page: Page, username: string, password: string, workspace?: string) {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign in' }).click());
  const picker = page.getByRole('heading', { name: 'Choose a workspace' });
  const signedIn = page.getByTestId('account');
  await expect(picker.or(signedIn).first()).toBeVisible();
  if (await picker.isVisible()) {
    if (!workspace) throw new Error('the administrator is in several workspaces: set E2E_ADMIN_WORKSPACE');
    await reloadingAfter(page, () => page.getByRole('button', { name: workspace, exact: true }).click());
  }
}

/** The member's own browser, signed in with a temporary password: it may only change it. */
async function memberSignsIn(browser: Browser, username: string, password: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, username, password);
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  return page;
}

/** A member's confirmation dialog (#252): it names the member and, when the run knows it, the workspace. */
function confirmation(page: Page, action: 'remove' | 'reset', username: string) {
  if (action === 'reset') return page.getByRole('dialog', { name: `Reset ${username}'s password?` });
  const name = admin.workspace ? `Remove ${username} from ${admin.workspace}?` : new RegExp(`^Remove ${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} from .+\\?$`);
  return page.getByRole('dialog', { name });
}

/** The page's session ended: a reload shows the sign-in page. */
async function expectSignedOut(page: Page) {
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

test.describe('the Admin view @prod', () => {
  test.beforeAll(() => {
    if (!admin.username || !admin.password) throw new Error('set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD (see this file)');
  });

  test('create, change roles, reset and remove a member; the temporary password shows once', async ({ browser }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    const username = `e2e.${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

    await signIn(page, admin.username, admin.password, admin.workspace);
    await page.getByLabel('Role').selectOption('administrator');
    await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
    await expect(page.locator(`[data-member="${admin.username}"]`)).toContainText('(you)');

    // Create: the temporary password, once, with a copy button.
    const create = page.getByRole('region', { name: 'Create an account' });
    await create.getByLabel('Username').fill(username);
    await create.getByLabel('Name', { exact: true }).fill('E2E Member');
    await create.getByRole('checkbox', { name: 'planner' }).check();
    await create.getByRole('button', { name: 'Create account' }).click();
    const dialog = page.getByRole('dialog', { name: `Temporary password for ${username}` });
    await expect(dialog).toBeVisible();
    const created = await dialog.getByTestId('temporary-password').inputValue();
    expect(created.length).toBeGreaterThanOrEqual(20);
    await dialog.getByRole('button', { name: 'Copy' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(created);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    const row = page.locator(`[data-member="${username}"]`);
    await expect(row).toContainText('planner');
    await expect(row).toContainText('temporary password');

    // Change roles: the member's session in this workspace ends.
    const member = await memberSignsIn(browser, username, created);
    await row.getByRole('button', { name: 'Change roles' }).click();
    await row.getByRole('checkbox', { name: 'warehouse' }).check();
    await row.getByRole('button', { name: 'Save roles' }).click();
    await expect(row.getByRole('cell').nth(2)).toHaveText('planner, warehouse');
    await expectSignedOut(member);

    // Reset: a new temporary password, once; every session of the account ends.
    const again = await memberSignsIn(browser, username, created);
    await row.getByRole('button', { name: 'Reset password' }).click();
    const confirmReset = confirmation(page, 'reset', username);
    await expect(confirmReset).toContainText(`A temporary password is then shown to you once, to give to ${username}`);
    await confirmReset.getByRole('button', { name: 'Reset' }).click();
    await expect(confirmReset).toHaveCount(0);
    await expect(dialog).toBeVisible();
    const reset = await dialog.getByTestId('temporary-password').inputValue();
    expect(reset).not.toBe(created);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);
    await expectSignedOut(again);
    const after = await memberSignsIn(browser, username, reset);

    // Remove: the row goes, and so does the member's session here.
    await row.getByRole('button', { name: 'Remove' }).click();
    const confirmRemove = confirmation(page, 'remove', username);
    await expect(confirmRemove).toContainText('Their account stays');
    await expect(confirmRemove.getByRole('button', { name: 'Cancel' }), 'the safe choice has the focus').toBeFocused();
    await confirmRemove.getByRole('button', { name: 'Remove' }).click();
    await expect(confirmRemove).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expectSignedOut(after);

    // Neither password stayed anywhere the page keeps things, nor went to the console.
    const kept = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, url: location.href }));
    const html = await page.content();
    for (const password of [created, reset]) {
      expect(kept).not.toContain(password);
      expect(html).not.toContain(password);
      expect(logged.join('\n')).not.toContain(password);
    }
    await context.close();
  });

  test('the stable refusals read in plain words', async ({ page }) => {
    await signIn(page, admin.username, admin.password, admin.workspace);
    await page.getByLabel('Role').selectOption('administrator');

    const create = page.getByRole('region', { name: 'Create an account' });
    await create.getByLabel('Username').fill(admin.username);
    await create.getByLabel('Name', { exact: true }).fill('Taken');
    await create.getByRole('checkbox', { name: 'planner' }).check();
    await create.getByRole('button', { name: 'Create account' }).click();
    await expect(create.getByRole('alert')).toHaveText('That username is taken. Choose another, or add the existing account below.');

    const me = page.locator(`[data-member="${admin.username}"]`);
    await me.getByRole('button', { name: 'Reset password' }).click();
    const confirmReset = confirmation(page, 'reset', admin.username);
    await confirmReset.getByRole('button', { name: 'Reset' }).click();
    await expect(confirmReset, 'a refusal closes the dialog and shows in the row').toHaveCount(0);
    await expect(me.getByRole('alert')).toHaveText("You can't reset your own password. Use Change password at the top instead.");

    // Only where the administrator is the workspace's one administrator: otherwise this would demote them.
    const administrators = page.locator('[data-member]').filter({ has: page.getByRole('cell', { name: /administrator/ }) });
    if ((await administrators.count()) === 1) {
      await me.getByRole('button', { name: 'Change roles' }).click();
      await me.getByRole('checkbox', { name: 'administrator' }).uncheck();
      await me.getByRole('checkbox', { name: 'planner' }).check();
      await me.getByRole('button', { name: 'Save roles' }).click();
      await expect(me.getByRole('alert')).toHaveText('The workspace must keep an administrator who can sign in. Make someone else an administrator first.');
    }
  });
});
