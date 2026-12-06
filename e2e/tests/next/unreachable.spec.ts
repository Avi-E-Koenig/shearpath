// The session request failing (#263): the api unreachable, a 404 (no api behind the host) or a
// 5xx. The shell says the server can't be reached, with a Retry, instead of an endless skeleton;
// while the request is only pending, the skeleton stays.
import { expect, type Page, test } from '@playwright/test';

const SESSION = '**/api/v1/session';

/** Fails every session request with `fail` until `up` is called; returns the count of requests seen. */
async function serverDown(page: Page, fail: 'not-found' | 'server-error' | 'network') {
  let down = true;
  let requests = 0;
  await page.route(SESSION, async (route) => {
    requests++;
    if (!down) return route.continue();
    if (fail === 'network') return route.abort('failed');
    return route.fulfill({ status: fail === 'not-found' ? 404 : 502, contentType: 'text/html', body: '<h1>Not here</h1>' });
  });
  return { up: () => (down = false), requests: () => requests };
}

for (const fail of ['not-found', 'server-error', 'network'] as const) {
  test(`a session request that fails (${fail}) shows the error and a working Retry`, async ({ page }) => {
    const server = await serverDown(page, fail);
    await page.goto('/');

    const error = page.getByText("The server can't be reached right now.");
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(error).toBeVisible();
    await expect(retry).toBeVisible();
    await expect(page.getByLabel('Loading')).toHaveCount(0);

    // Retry asks again: still down, the error comes back.
    const before = server.requests();
    await retry.click();
    await expect.poll(server.requests).toBeGreaterThan(before);
    await expect(error).toBeVisible();

    // Back up: Retry opens the app.
    server.up();
    await retry.click();
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
    await expect(error).toHaveCount(0);
  });
}

test('the skeleton shows while the session request is pending', async ({ page }) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(SESSION, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto('/');

  await expect(page.getByLabel('Loading').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

  release();
  await expect(page.getByRole('combobox', { name: 'Role' })).toHaveValue('planner');
});
