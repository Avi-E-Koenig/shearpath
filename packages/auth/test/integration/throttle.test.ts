import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, sql } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMembership,
  changePassword,
  createAccount,
  resolveSession,
  signIn,
  SignInThrottled,
  type Throttle,
  type ThrottleLimits,
} from '../../src/index.ts';

// Sign-in throttling against PostgreSQL (#181): failures counted in auth.attempt per username and
// per address, the same on every pool (every replica, and after a restart), never racing past the
// limit, alike for unknown usernames, and with wrong current passwords at a change counted too.

const scratch = scratchDatabases();
/** Every workspace serves requests: sign-in's own tests retire none. */
const everyActive = async <T>(ids: T[]) => ids;
let db: string;
let auth: Database;

beforeAll(async () => {
  db = await scratch.migrated();
  auth = await scratch.pool(db, 'shearpath_auth', 25);
});
afterAll(() => scratch.cleanUp());

const PASSWORD = 'correct horse battery staple';
const WRONG = 'wrong horse battery staple';
const MINUTE = 60_000;
/** The first delay, a minute, give or take the second a slow runner takes between the failure and the check. */
const MINUTE_LEFT = /^sign-in-throttled (59|60)s$/;
const limits: ThrottleLimits = {
  windowMs: 15 * MINUTE,
  accountFailures: 5,
  addressFailures: 30,
  baseDelayMs: MINUTE,
  maxDelayMs: 15 * MINUTE,
  retentionMs: 24 * 60 * MINUTE,
};
let n = 0;
const fresh = (prefix: string) => `${prefix}-${++n}`;
/** A new address per test, so tests don't count each other's failures. */
const from = (): Throttle => ({ address: `198.51.100.${++n % 250}`, limits });

async function member(username = fresh('member')) {
  const { accountId } = await createAccount(auth, { username, displayName: 'Tess Throttle', password: PASSWORD, mustChangePassword: false });
  await addMembership(auth, { accountId, workspaceId: await scratch.workspace(db), roles: ['planner'] });
  return { username, accountId };
}

/** The refusal an attempt ends with: its code, and its Retry-After when throttled; or 'ok'. */
async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return 'ok';
  } catch (error) {
    if (error instanceof SignInThrottled) return `${error.refusal.code} ${error.retryAfterSeconds}s`;
    if (error instanceof DomainRefusal) return error.refusal.code;
    throw error;
  }
}
const attempt = (username: string, password: string, throttle: Throttle, pool = auth) =>
  outcome(signIn(pool, { username, password, sharedDevice: true }, throttle, everyActive));
const fail = async (username: string, throttle: Throttle, times: number) => {
  for (let i = 0; i < times; i++) expect(await attempt(username, WRONG, throttle)).toBe('sign-in-failed');
};
/** Moves a username's recorded attempts this far into the past, as if that time had passed. */
const age = (username: string, ms: number) => psql(db, `UPDATE auth.attempt SET attempted_at = attempted_at - interval '${ms / 1000} seconds' WHERE username = '${username}'`);
const attempts = async (username: string) => Number((await psql(db, `SELECT count(*) FROM auth.attempt WHERE username = '${username}'`)).trim());

describe('an account', () => {
  it('is refused after 5 failures in 15 minutes, even with the right password, which goes unchecked', async () => {
    const { username } = await member();
    const throttle = from();
    await fail(username, throttle, 5);
    expect(await attempt(username, PASSWORD, throttle)).toMatch(MINUTE_LEFT);
    // Another address is refused too: the account's limit is the account's, wherever it is tried.
    expect(await attempt(username, PASSWORD, from())).toMatch(MINUTE_LEFT);
  });

  it('is refused for an increasing delay, up to 15 minutes, and never for good', async () => {
    const { username } = await member();
    // A long window, so that no failure leaves it while the delays pass.
    const throttle = { ...from(), limits: { ...limits, windowMs: 60 * MINUTE } };
    await fail(username, throttle, 5);
    const delays: string[] = [];
    for (const minutes of [1, 2, 4, 8, 15]) {
      delays.push(await attempt(username, WRONG, throttle));
      await age(username, minutes * MINUTE - 2000);
      expect(await attempt(username, WRONG, throttle)).toMatch(/^sign-in-throttled [12]s$/);
      await age(username, 2000);
      expect(await attempt(username, WRONG, throttle)).toBe('sign-in-failed');
    }
    expect(delays).toEqual(['sign-in-throttled 60s', 'sign-in-throttled 120s', 'sign-in-throttled 240s', 'sign-in-throttled 480s', 'sign-in-throttled 900s']);
    // The longest delay passes like the others: the right password works again.
    await age(username, 15 * MINUTE);
    expect(await attempt(username, PASSWORD, throttle)).toBe('ok');
  });

  it("doesn't count refused attempts, so retrying while refused never lengthens the delay", async () => {
    const { username } = await member();
    const throttle = from();
    await fail(username, throttle, 5);
    for (let i = 0; i < 10; i++) expect(await attempt(username, WRONG, throttle)).toMatch(/^sign-in-throttled/);
    expect(await attempts(username)).toBe(5);
    await age(username, MINUTE + 1000);
    expect(await attempt(username, PASSWORD, throttle)).toBe('ok');
  });

  it("has its failures cleared by a successful sign-in, so its own person isn't locked out by old typos", async () => {
    const { username } = await member();
    const throttle = from();
    await fail(username, throttle, 4);
    expect(await attempt(username, PASSWORD, throttle)).toBe('ok');
    await fail(username, throttle, 4);
    expect(await attempt(username, PASSWORD, throttle)).toBe('ok');
    // Only failures after the latest success count: five more, and it is refused again.
    await fail(username, throttle, 5);
    expect(await attempt(username, PASSWORD, throttle)).toMatch(MINUTE_LEFT);
  });

  it('refuses an unknown username exactly as an existing one', async () => {
    const { username } = await member();
    const ghost = fresh('ghost');
    const throttle = from();
    for (let i = 0; i < 5; i++) {
      await fail(username, throttle, 1);
      await fail(ghost, throttle, 1);
    }
    // The same refusal, by code and delay, whether or not the account exists.
    expect(await attempt(username, PASSWORD, throttle)).toMatch(MINUTE_LEFT);
    expect(await attempt(ghost, PASSWORD, throttle)).toMatch(MINUTE_LEFT);
    // A username in another case is the same username.
    expect(await attempt(username.toUpperCase(), PASSWORD, throttle)).toMatch(MINUTE_LEFT);
  });
});

describe('an address', () => {
  it('is refused after 30 failures in 15 minutes, for any username, until they age out', async () => {
    const { username } = await member();
    const throttle = from();
    for (let i = 0; i < 30; i++) expect(await attempt(fresh('guess'), WRONG, throttle)).toBe('sign-in-failed');
    // 15 minutes from the oldest of the 30, made moments ago: a slow runner shaves a few seconds.
    expect(await attempt(username, PASSWORD, throttle)).toMatch(/^sign-in-throttled (8[5-9]\d|900)s$/);
    // Another address may still sign in.
    expect(await attempt(username, PASSWORD, from())).toBe('ok');
    await psql(db, `UPDATE auth.attempt SET attempted_at = attempted_at - interval '15 minutes' WHERE address = '${throttle.address}'`);
    expect(await attempt(username, PASSWORD, throttle)).toBe('ok');
  });

  it("isn't let off by a success: one account's success from it doesn't clear its count", async () => {
    const own = await member();
    const throttle = from();
    for (let i = 0; i < 29; i++) await attempt(fresh('guess'), WRONG, throttle);
    expect(await attempt(own.username, PASSWORD, throttle)).toBe('ok');
    expect(await attempt(fresh('guess'), WRONG, throttle)).toBe('sign-in-failed');
    expect(await attempt(own.username, PASSWORD, throttle)).toMatch(/^sign-in-throttled/);
  });
});

describe('the count', () => {
  it('lives in PostgreSQL: another pool, as another replica or a restarted api, sees it', async () => {
    const { username } = await member();
    await fail(username, from(), 5);
    const restarted = await scratch.pool(db, 'shearpath_auth');
    expect(await attempt(username, PASSWORD, from(), restarted)).toMatch(MINUTE_LEFT);
  });

  it("can't be raced past: of many concurrent failures, only the limit's worth are checked", async () => {
    const { username } = await member();
    const throttle = from();
    const results = await Promise.all(Array.from({ length: 20 }, () => attempt(username, WRONG, throttle)));
    expect(results.filter((result) => result === 'sign-in-failed')).toHaveLength(5);
    expect(results.filter((result) => result.startsWith('sign-in-throttled'))).toHaveLength(15);
    expect(await attempts(username)).toBe(5);
  });

  it('prunes attempts older than the retention', async () => {
    const old = fresh('old');
    await fail(old, from(), 1);
    await age(old, 24 * 60 * MINUTE + 1000);
    await attempt(fresh('other'), WRONG, from());
    expect(await attempts(old)).toBe(0);
  });
});

describe('a password change (#181 carry-over from #182)', () => {
  it("counts a wrong current password against the account, so a session left open can't guess it", async () => {
    const { username } = await member();
    const throttle = from();
    const { token } = await signIn(auth, { username, password: PASSWORD, sharedDevice: false }, throttle, everyActive);
    const session = await resolveSession(auth, token, { maxAgeMs: 12 * 60 * MINUTE, idleMs: 15 * MINUTE });
    const change = (current: string) => outcome(changePassword(auth, session, { currentPassword: current, newPassword: 'a brand new passphrase' }, throttle));
    for (let i = 0; i < 5; i++) expect(await change(WRONG)).toBe('wrong-password');
    expect(await change(PASSWORD)).toMatch(MINUTE_LEFT);
    expect(await attempt(username, PASSWORD, from())).toMatch(MINUTE_LEFT);
    expect(await auth.query(sql`select count(*)::int as n from auth.attempt where username = ${username} and not succeeded`)).toEqual([{ n: 5 }]);
  });

  it("has the account's failures cleared by a successful change, as by a sign-in", async () => {
    const { username } = await member();
    const throttle = from();
    const { token } = await signIn(auth, { username, password: PASSWORD, sharedDevice: false }, throttle, everyActive);
    const session = await resolveSession(auth, token, { maxAgeMs: 12 * 60 * MINUTE, idleMs: 15 * MINUTE });
    for (let i = 0; i < 4; i++) {
      expect(await outcome(changePassword(auth, session, { currentPassword: WRONG, newPassword: 'a brand new passphrase' }, throttle))).toBe('wrong-password');
    }
    expect(await outcome(changePassword(auth, session, { currentPassword: PASSWORD, newPassword: 'a brand new passphrase' }, throttle))).toBe('ok');
    await fail(username, throttle, 4);
    expect(await attempt(username, 'a brand new passphrase', throttle)).toBe('ok');
  });
});
