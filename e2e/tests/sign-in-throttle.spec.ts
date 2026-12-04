// Sign-in throttling in prod mode (#181): after 5 failures for a username, the sign-in page says
// in plain words that there were too many attempts, alike for a username nobody has. Needs no
// account: it signs in as a new, unknown username each run. Run against a stack out of demo mode,
// by `pnpm test:e2e:prod` (see admin.spec.ts):
//   DEMO_MODE=false docker compose up -d --force-recreate --wait api
// Each run adds 5 failures to the browser's address, of the 30 it may have in 15 minutes.
import { expect, test } from '@playwright/test';

test('sign-in refuses a username after 5 failures, in plain words @prod', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (message) => logged.push(message.text()));
  const username = `e2e.nobody.${Date.now().toString(36)}`;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username').fill(username);
  // The page empties the password after each refusal.
  const tryPassword = () => page.getByLabel('Password').fill('not the password at all');
  for (let i = 0; i < 5; i++) {
    await tryPassword();
    const answered = page.waitForResponse((response) => response.url().endsWith('/api/v1/session/sign-in'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    expect((await answered).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('the username or password is wrong');
  }

  await tryPassword();
  const throttled = page.waitForResponse((response) => response.url().endsWith('/api/v1/session/sign-in'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  const response = await throttled;
  expect(response.status()).toBe(429);
  expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0);
  await expect(page.getByRole('alert')).toHaveText('too many failed attempts; try again later');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(logged.filter((line) => !/status of 40[01]|status of 429/.test(line))).toEqual([]);
});
