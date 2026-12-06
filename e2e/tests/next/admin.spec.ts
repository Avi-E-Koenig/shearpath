// The Admin view on web-next (#215), in prod mode: what the @prod admin spec (tests/admin.spec.ts,
// run here too) doesn't cover. An account another workspace's administrator created is added
// here as an existing account, the add's refusals read in plain words, and resetting its
// password is refused: it belongs to a workspace this administrator doesn't administer. Run by
// `pnpm test:e2e:prod` (scripts/e2e-prod.sh), which bootstraps both administrators.
import { type Browser, expect, type Page, test } from '@playwright/test';
import { reloadingAfter } from '../reloads.ts';

const north = { username: process.env.E2E_ADMIN_USERNAME ?? '', password: process.env.E2E_ADMIN_PASSWORD ?? '' };
const south = { username: process.env.E2E_SECOND_ADMIN_USERNAME ?? '', password: process.env.E2E_SECOND_ADMIN_PASSWORD ?? '' };

async function signedIn(browser: Browser, account: { username: string; password: string }): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Username').fill(account.username);
  await page.getByLabel('Password').fill(account.password);
  await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign in' }).click());
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
  return page;
}

test.describe('web-next Admin view @prod', () => {
  test.beforeAll(() => {
    if (!north.username || !south.username) throw new Error('run by `pnpm test:e2e:prod`, which sets E2E_ADMIN_* and E2E_SECOND_ADMIN_* (scripts/e2e-prod.sh)');
  });

  test('an existing account is added with its roles; its password is not this administrator’s to reset', async ({ browser }) => {
    const username = `e2e.x${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

    // South's administrator creates the account in South.
    const southPage = await signedIn(browser, south);
    const create = southPage.getByRole('region', { name: 'Create an account' });
    await create.getByLabel('Username').fill(username);
    await create.getByLabel('Name', { exact: true }).fill('E2E Shared Member');
    await create.getByRole('checkbox', { name: 'supervisor' }).check();
    await create.getByRole('button', { name: 'Create account' }).click();
    await southPage.getByRole('dialog', { name: `Temporary password for ${username}` }).getByRole('button', { name: 'Close' }).click();

    // North's administrator: an unknown username is refused, then the account is added as a planner.
    const page = await signedIn(browser, north);
    const add = page.getByRole('region', { name: 'Add an existing account' });
    const submit = add.getByRole('button', { name: 'Add member' });
    await add.getByLabel('Username').fill(`${username}.nobody`);
    await expect(submit, 'no role chosen yet').toBeDisabled();
    await add.getByRole('checkbox', { name: 'planner' }).check();
    await submit.click();
    await expect(add.getByRole('alert')).toHaveText('No account has that username. Create it above instead.');

    await add.getByLabel('Username').fill(username);
    await submit.click();
    const row = page.locator(`[data-member="${username}"]`);
    await expect(row.getByRole('cell').nth(2)).toHaveText('planner');
    await expect(row).toContainText('temporary password');
    await expect(add.getByRole('alert')).toHaveCount(0);
    await expect(add.getByLabel('Username'), 'the form starts over').toHaveValue('');

    // Adding it again is refused.
    await add.getByLabel('Username').fill(username);
    await add.getByRole('checkbox', { name: 'planner' }).check();
    await submit.click();
    await expect(add.getByRole('alert')).toHaveText('That account is already a member of this workspace.');

    // Its password belongs to South's administrator too: a reset here is refused, in its row.
    await row.getByRole('button', { name: 'Reset password' }).click();
    const confirmReset = page.getByRole('dialog', { name: `Reset ${username}'s password?` });
    await expect(confirmReset).toContainText('Every session of the account ends at once.');
    await expect(confirmReset.getByRole('button', { name: 'Cancel' }), 'the safe choice has the focus').toBeFocused();
    await confirmReset.getByRole('button', { name: 'Reset' }).click();
    await expect(confirmReset).toHaveCount(0);
    await expect(row.getByRole('alert')).toHaveText(
      "This account also belongs to a workspace you don't administer, so you can't reset its password. Only an administrator of all its workspaces can.",
    );
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Cancel, Escape and a click outside each leave the member as it was; then it's removed from
    // North, and stays in South. The dialog names the workspace (North's, by e2e-prod.sh's naming).
    const confirmRemove = page.getByRole('dialog', { name: new RegExp(`^Remove ${username.replaceAll('.', '\\.')} from E2E North .+\\?$`) });
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(confirmRemove).toContainText(`${username} loses their roles in E2E North`);
    await confirmRemove.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmRemove).toHaveCount(0);
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(confirmRemove).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmRemove).toHaveCount(0);
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(confirmRemove).toBeVisible();
    await page.mouse.click(5, 5); // the backdrop, outside the dialog
    await expect(confirmRemove).toHaveCount(0);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Change roles' }).click();
    await row.getByRole('checkbox', { name: 'planner' }).uncheck();
    await expect(row.getByRole('button', { name: 'Save roles' }), 'a member keeps at least one role').toBeDisabled();
    await row.getByRole('button', { name: 'Cancel' }).click();
    await expect(row.getByRole('cell').nth(2)).toHaveText('planner');
    // While the removal runs (held back here), the confirm button is busy: a second press sends nothing.
    const removals: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/v1/admin/members/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      removals.push(route.request().url());
      await held;
      await route.fallback();
    });
    await row.getByRole('button', { name: 'Remove' }).click();
    const confirm = confirmRemove.getByRole('button', { name: 'Remove' });
    await confirm.click();
    await expect(confirm).toBeDisabled();
    await confirm.click({ force: true });
    await page.keyboard.press('Escape');
    await expect(confirmRemove, 'it stays open while the removal runs').toBeVisible();
    release();
    await expect(confirmRemove).toHaveCount(0);
    expect(removals).toHaveLength(1);
    await expect(row).toHaveCount(0);
    await southPage.reload();
    await expect(southPage.locator(`[data-member="${username}"]`)).toContainText('supervisor');
  });
});
