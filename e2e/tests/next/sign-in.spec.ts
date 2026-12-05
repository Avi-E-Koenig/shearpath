// Sign-in on web-next (#209, ADR 0023), served on its own port until the cutover: the `next`
// project runs these against it (playwright.config.ts). In prod mode, an administrator signs in
// (the shared-device choice included) and out, and each refusal shows inline in the api's words:
// a wrong password (401), an account with no open workspace (403) and too many attempts (429).
// In demo mode, a visitor lands in a demo session with no sign-in. Run by `pnpm test:e2e` and
// `pnpm test:e2e:prod` (scripts/e2e-prod.sh, which bootstraps the administrator).
// The 429 test adds 5 failures to the browser's address, of the 30 it may have in 15 minutes.
import { expect, type Page, request, test } from '@playwright/test';
import { appAlert } from '../alerts.ts';
import { reloadingAfter } from '../reloads.ts';

const admin = { username: process.env.E2E_ADMIN_USERNAME ?? '', password: process.env.E2E_ADMIN_PASSWORD ?? '' };
const signInAnswer = (page: Page) => page.waitForResponse((response) => response.url().endsWith('/api/v1/session/sign-in'));

/** Fills in the sign-in page, leaving "This is a shared device" as given, and presses Sign in. */
async function fillAndSubmit(page: Page, username: string, password: string, { sharedDevice = true } = {}) {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('checkbox', { name: /This is a shared device/ }).setChecked(sharedDevice);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('web-next sign-in @prod', () => {
  test.beforeAll(() => {
    if (!admin.username || !admin.password) throw new Error('run by `pnpm test:e2e:prod`, which sets E2E_ADMIN_* (scripts/e2e-prod.sh)');
  });

  test('an administrator signs in on a personal device, lands in the shell, and signs out', async ({ page }) => {
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    await page.goto('/');
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /This is a shared device/ }), 'a shared device is the default').toBeChecked();

    await reloadingAfter(page, () => fillAndSubmit(page, admin.username, admin.password, { sharedDevice: false }));
    // An administrator-only session's one view.
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId('account')).toHaveText('E2E Admin North');
    const session = (await (await page.request.get('/api/v1/session')).json()) as { sharedDevice: boolean; roles: string[] };
    expect(session).toMatchObject({ sharedDevice: false, roles: ['administrator'] });
    // A deep link to the sign-in page, with a session, goes straight on.
    await page.goto('/sign-in');
    await expect(page.getByTestId('account')).toHaveText('E2E Admin North');
    await expect(page).toHaveURL(/\/admin$/);

    await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign out' }).click());
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect((await page.request.get('/api/v1/session')).status()).toBe(401);
    expect(logged.join('\n')).not.toContain(admin.password);
  });

  test('a wrong password is refused beside the form, and the password is emptied', async ({ page }) => {
    await page.goto('/sign-in');
    const answered = signInAnswer(page);
    await fillAndSubmit(page, admin.username, 'not the password at all');
    expect((await answered).status()).toBe(401);
    await expect(appAlert(page)).toHaveText('the username or password is wrong');
    // Exactly the one refusal: Next's route announcer, also role=alert, is not the app's (alerts.ts).
    await expect(appAlert(page)).toHaveCount(1);
    await expect(appAlert(page)).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('an account with no open workspace is refused in plain words', async ({ page, baseURL }) => {
    // A member the administrator creates and then removes: the right password, but nowhere to go.
    const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL!, 'Acting-Role': 'administrator' } });
    expect((await api.post('/api/v1/session/sign-in', { data: { ...admin, sharedDevice: false } })).status()).toBe(200);
    const username = `e2e.next.removed.${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    const created = await api.post('/api/v1/admin/members', { data: { username, displayName: 'E2E Removed', roles: ['planner'] } });
    expect(created.status()).toBe(201);
    const { member, temporaryPassword } = (await created.json()) as { member: { accountId: string }; temporaryPassword: string };
    expect((await api.delete(`/api/v1/admin/members/${member.accountId}`)).status()).toBe(204);
    await api.dispose();

    await page.goto('/sign-in');
    const answered = signInAnswer(page);
    await fillAndSubmit(page, username, temporaryPassword);
    expect((await answered).status()).toBe(403);
    await expect(appAlert(page)).toHaveText('this account belongs to no open workspace; ask an administrator');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('after 5 failures for a username, sign-in says there were too many attempts', async ({ page }) => {
    const username = `e2e.next.nobody.${Date.now().toString(36)}`;
    await page.goto('/sign-in');
    for (let i = 0; i < 5; i++) {
      const answered = signInAnswer(page);
      await fillAndSubmit(page, username, 'not the password at all');
      expect((await answered).status()).toBe(401);
    }
    const throttled = signInAnswer(page);
    await fillAndSubmit(page, username, 'not the password at all');
    expect((await throttled).status()).toBe(429);
    await expect(appAlert(page)).toHaveText('too many failed attempts; try again later');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
});

test('in demo mode, web-next lands in a demo session with no sign-in', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (message) => message.type() === 'error' && logged.push(message.text()));
  await page.goto('/');
  await expect(page.getByText('Demo', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/planner$/);
  // A deep link to the sign-in page goes straight on to the demo.
  await page.goto('/sign-in');
  await expect(page).toHaveURL(/\/planner$/);
  await expect(page.getByText('Demo', { exact: true }).first()).toBeVisible();
  expect(logged).toEqual([]);
});
