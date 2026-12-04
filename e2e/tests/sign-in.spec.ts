// Prod-mode sign-in end to end (#186): a member signs in, chooses their own password, and is in
// their one workspace straight away; signing out on a shared device ends the session for good; a
// member of two workspaces picks one after the password and switches without it. The members are
// set up through the administrators' API, never SQL. Run by `pnpm test:e2e:prod`
// (scripts/e2e-prod.sh), which bootstraps the two administrators, one per workspace.
import { type APIRequestContext, type BrowserContext, expect, type Page, request, test } from '@playwright/test';
import { reloadingAfter } from './reloads.ts';

const PASSWORD = 'my own chosen e2e passphrase';
const north = { username: process.env.E2E_ADMIN_USERNAME ?? '', password: process.env.E2E_ADMIN_PASSWORD ?? '' };
const south = { username: process.env.E2E_SECOND_ADMIN_USERNAME ?? '', password: process.env.E2E_SECOND_ADMIN_PASSWORD ?? '' };

/** An administrator's API, signed in (on a personal device) and acting as administrator. */
async function adminApi(baseURL: string, admin: { username: string; password: string }): Promise<APIRequestContext> {
  // The api refuses a state-changing request from another origin; this one is the app's own.
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL, 'Acting-Role': 'administrator' } });
  const signedIn = await api.post('/api/v1/session/sign-in', { data: { ...admin, sharedDevice: false } });
  expect(signedIn.status(), 'the administrator signs in').toBe(200);
  return api;
}

/** A new account in the first administrator's workspace (and the second's, if given): its id, username and temporary password. */
async function member(first: APIRequestContext, second?: APIRequestContext) {
  const username = `e2e.member.${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const created = await first.post('/api/v1/admin/members', { data: { username, displayName: 'E2E Member', roles: ['planner'] } });
  expect(created.status()).toBe(201);
  if (second) expect((await second.post('/api/v1/admin/members/existing', { data: { username, roles: ['supervisor'] } })).status()).toBe(201);
  const body = (await created.json()) as { member: { accountId: string }; temporaryPassword: string };
  return { accountId: body.member.accountId, username, temporary: body.temporaryPassword };
}

/** Signs in on the sign-in page, leaving "This is a shared device" as given. */
async function signIn(page: Page, username: string, password: string, { sharedDevice = true } = {}) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  const shared = page.getByRole('checkbox', { name: /This is a shared device/ });
  await expect(shared, 'a shared device is the default').toBeChecked();
  await shared.setChecked(sharedDevice);
  await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign in' }).click());
}

/** Replaces the temporary password with the member's own, the only thing it allows. */
async function choosePassword(page: Page, temporary: string) {
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  await page.getByLabel('Temporary password').fill(temporary);
  await page.getByLabel('New password (12 to 128 characters)').fill(PASSWORD);
  await page.getByLabel('New password again').fill(PASSWORD);
  await reloadingAfter(page, () => page.getByRole('button', { name: 'Change password' }).click());
}

/** The name of the workspace an administrator's session is in. */
async function workspaceName(api: APIRequestContext): Promise<string> {
  const session = (await (await api.get('/api/v1/session')).json()) as { workspaceId: string; workspaces: { id: string; name: string }[] };
  return session.workspaces.find((w) => w.id === session.workspaceId)!.name;
}

const sessionCookie = async (context: BrowserContext) => (await context.cookies()).find((cookie) => cookie.name === 'shearpath_session');

test.describe('prod-mode sign-in @prod', () => {
  let northApi: APIRequestContext;
  let southApi: APIRequestContext;

  test.beforeAll(async ({ baseURL }) => {
    if (!north.username || !north.password || !south.username || !south.password) {
      throw new Error('run by `pnpm test:e2e:prod`, which sets E2E_ADMIN_* and E2E_SECOND_ADMIN_* (scripts/e2e-prod.sh)');
    }
    northApi = await adminApi(baseURL!, north);
    southApi = await adminApi(baseURL!, south);
  });
  test.afterAll(async () => {
    await northApi?.dispose();
    await southApi?.dispose();
  });

  test('a member of one workspace goes straight in, and signing out on a shared device ends the session', async ({ page, context }) => {
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    const { username, temporary } = await member(northApi);

    await signIn(page, username, temporary);
    await choosePassword(page, temporary);
    // One workspace: no picker, and no workspace switch.
    await expect(page.getByTestId('account')).toHaveText('E2E Member');
    await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Workspace' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
    const session = (await (await page.request.get('/api/v1/session')).json()) as { sharedDevice: boolean; roles: string[] };
    expect(session).toMatchObject({ sharedDevice: true, roles: ['planner'] });

    const before = await sessionCookie(context);
    expect(before).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign out' }).click());
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    // The session is over on the server too: its old cookie, presented again, is refused.
    const replayed = await request.newContext({ baseURL: page.url(), extraHTTPHeaders: { Cookie: `shearpath_session=${before!.value}` } });
    expect((await replayed.get('/api/v1/session')).status()).toBe(401);
    await replayed.dispose();

    // The next person at the device signs in afresh; the member's own password works, on a personal device too.
    await signIn(page, username, PASSWORD, { sharedDevice: false });
    await expect(page.getByTestId('account')).toHaveText('E2E Member');
    expect(((await (await page.request.get('/api/v1/session')).json()) as { sharedDevice: boolean }).sharedDevice).toBe(false);
    for (const password of [temporary, PASSWORD]) expect(logged.join('\n')).not.toContain(password);
  });

  test('a member of two workspaces picks one after the password, and switches without it', async ({ page }) => {
    const { username, temporary } = await member(northApi, southApi);
    const names = await Promise.all(
      [northApi, southApi].map(async (api) => {
        const session = (await (await api.get('/api/v1/session')).json()) as { workspaceId: string; workspaces: { id: string; name: string }[] };
        return session.workspaces.find((w) => w.id === session.workspaceId)!.name;
      }),
    );
    const [northName, southName] = names as [string, string];

    await signIn(page, username, temporary);
    await choosePassword(page, temporary);
    const picker = page.getByRole('region', { name: 'Choose a workspace' });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('button')).toHaveText([northName, southName]);
    await reloadingAfter(page, () => picker.getByRole('button', { name: southName, exact: true }).click());

    // In South, as its supervisor; the header can switch to North.
    await expect(page.getByTestId('account')).toHaveText('E2E Member');
    const workspace = page.getByRole('combobox', { name: 'Workspace' });
    await expect(workspace.locator('option:checked')).toHaveText(southName);
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('supervisor');

    await reloadingAfter(page, () => workspace.selectOption({ label: northName }));
    await expect(workspace.locator('option:checked')).toHaveText(northName);
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);

    // Signing in again goes to the picker again: the choice belongs to a session, not the account.
    await reloadingAfter(page, () => page.getByRole('button', { name: 'Sign out' }).click());
    await signIn(page, username, PASSWORD);
    await expect(picker).toBeVisible();
  });

  test('a switch keeps its new session when the old one’s live socket drops first (#204)', async ({ page, context }) => {
    const { username, temporary } = await member(northApi, southApi);
    const northName = await workspaceName(northApi);
    const southName = await workspaceName(southApi);

    await signIn(page, username, temporary);
    await choosePassword(page, temporary);
    await reloadingAfter(page, () => page.getByRole('region', { name: 'Choose a workspace' }).getByRole('button', { name: northName, exact: true }).click());
    await expect(page.getByTestId('live-status')).toHaveText('live');

    // Hold the switch's response, with the new session's cookie, until the old session's socket has
    // been dropped and its reconnect refused: the order a busy server or network can give. The open
    // socket predates the listener, so the sockets it sees are reconnects; the gateway refuses one
    // with a session-required frame.
    const old = await sessionCookie(context);
    let refused = false;
    page.on('websocket', (socket) =>
      socket.on('framereceived', (frame) => {
        if (String(frame.payload).includes('session-required')) refused = true;
      }),
    );
    let held = 0;
    await page.route('**/api/v1/session/workspace', async (route) => {
      const response = await route.fetch();
      // route.fetch() stores the new cookie in the browser at once; a browser only gets it with the
      // response, so put the old one back until the held response is fulfilled.
      await context.addCookies([old!]);
      await expect.poll(() => refused, { timeout: 10_000 }).toBe(true);
      // Long enough for the live client to rejoin and, unguarded, reload over the request.
      await page.waitForTimeout(2000);
      held++;
      await route.fulfill({ response });
    });
    const workspace = page.getByRole('combobox', { name: 'Workspace' });
    await reloadingAfter(page, () => workspace.selectOption({ label: southName }));
    expect(held).toBe(1);

    await expect(workspace.locator('option:checked')).toHaveText(southName);
    await expect(page.getByTestId('account')).toHaveText('E2E Member');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
    await expect(page.getByTestId('live-status')).toHaveText('live');
  });

  test('a refused workspace switch says why, and leaves the member where they were (#199)', async ({ page }) => {
    const { accountId, username, temporary } = await member(northApi, southApi);
    const northName = await workspaceName(northApi);
    const southName = await workspaceName(southApi);

    await signIn(page, username, temporary);
    await choosePassword(page, temporary);
    await reloadingAfter(page, () => page.getByRole('region', { name: 'Choose a workspace' }).getByRole('button', { name: northName, exact: true }).click());
    const workspace = page.getByRole('combobox', { name: 'Workspace' });
    await expect(workspace.locator('option:checked')).toHaveText(northName);

    // South's administrator removes the member there while their page still offers South.
    expect((await southApi.delete(`/api/v1/admin/members/${accountId}`)).status()).toBe(204);
    await workspace.selectOption({ label: southName });
    await expect(page.getByTestId('switch-error')).toHaveText('this account is not a member of that workspace');
    await expect(workspace.locator('option:checked')).toHaveText(northName);
    await expect(page.getByTestId('account')).toHaveText('E2E Member');
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
  });
});
