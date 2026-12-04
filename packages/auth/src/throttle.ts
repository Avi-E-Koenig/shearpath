import { type Database, DomainRefusal, sql } from '@shearpath/platform';
import { z } from 'zod';

// Sign-in throttling (ADR 0022, #181): failed password checks are counted in auth.attempt, so every
// api replica sees the same counts. An account (by the username tried, whether or not it exists)
// is refused for an increasing delay after too many failures; an address, while it has too many.
// No lock is permanent: failures age out of the window, and a refused attempt isn't counted. A
// success clears the account's failures (the right password, at sign-in or a password change), but
// never an address's: those only age out, so an attacker's own account can't reset them.

export interface ThrottleLimits {
  /** How far back failures count. */
  windowMs: number;
  /** Failures for one username in the window before its attempts are refused. */
  accountFailures: number;
  /** Failures from one address in the window before its attempts are refused. */
  addressFailures: number;
  /** The refusal after `accountFailures` failures; it doubles with each further one. */
  baseDelayMs: number;
  /** The longest an account is refused after its latest failure. */
  maxDelayMs: number;
  /** How long attempts are kept before they are pruned. */
  retentionMs: number;
}

/** Where an attempt comes from, and the limits it meets. */
export interface Throttle {
  /** The client's address, as the api sees it through the proxy. */
  address: string;
  limits: ThrottleLimits;
}

/**
 * The refusal of a throttled attempt: 429 sign-in-throttled, with how long until the next one may
 * be tried. It depends only on attempts by the username and address as given, so it is the same
 * whether or not the account exists, and its password is never checked.
 */
export class SignInThrottled extends DomainRefusal {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super({ status: 429, code: 'sign-in-throttled', detail: 'too many failed attempts; try again later' });
    this.name = 'SignInThrottled';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** An attempt under way: it counts as a failure until it succeeds. */
export interface Attempt {
  /** The password matched: the attempt is a success, which clears the account's failures before it. */
  succeeded(): Promise<void>;
}

/** The key an attempt is counted under: the username as the account would store it, matching or not. */
export const attemptKey = (username: unknown): string => (typeof username === 'string' ? username.trim().toLowerCase().slice(0, 200) : '');

/**
 * How long an account is refused after `failures` failures in the window, the latest of them
 * `sinceLatestMs` ago: 0 if it may try now.
 */
export function accountDelayMs(limits: ThrottleLimits, failures: number, sinceLatestMs: number): number {
  if (failures < limits.accountFailures) return 0;
  const delay = Math.min(limits.maxDelayMs, limits.baseDelayMs * 2 ** Math.min(failures - limits.accountFailures, 30));
  return Math.max(0, delay - sinceLatestMs);
}

/**
 * How long an address is refused, given the ages of its failures in the window, newest first: until
 * enough of them age out of the window that fewer than `addressFailures` remain. 0 if it may try now.
 */
export function addressDelayMs(limits: ThrottleLimits, agesMs: readonly number[]): number {
  if (agesMs.length < limits.addressFailures) return 0;
  // The newest failure that must age out for the count to drop below the limit.
  const blocking = agesMs[limits.addressFailures - 1]!;
  return Math.max(0, limits.windowMs - blocking);
}

const seconds = (ms: number) => ms / 1000;
// Two-key advisory locks, apart from the outbox publisher's single-key one: one class per kind.
const USERNAME_LOCK = 181_001;
const ADDRESS_LOCK = 181_002;

const Counts = z.object({ failures: z.coerce.number(), since_latest_ms: z.coerce.number().nullable() });

/**
 * Starts an attempt for a username from an address: refuses it (SignInThrottled) if either is
 * throttled, and otherwise records it as a failure before the password is checked, so concurrent
 * attempts count each other and can't race past the limit. The caller reports a matching password
 * with `succeeded()`. Attempts older than the retention are pruned on the way.
 */
export async function beginAttempt(auth: Database, username: unknown, { address, limits }: Throttle): Promise<Attempt> {
  const key = attemptKey(username);
  const window = seconds(limits.windowMs);
  const outcome = await auth.transaction('read committed', async (tx): Promise<{ id: string } | { delayMs: number }> => {
    // Always the username's lock, then the address's: two attempts never wait on each other in a cycle.
    await tx.query(sql`select pg_advisory_xact_lock(${USERNAME_LOCK}, hashtext(${key}))`);
    await tx.query(sql`select pg_advisory_xact_lock(${ADDRESS_LOCK}, hashtext(${address}::inet::text))`);
    const [counts] = await tx.query(sql`
      select count(*) as failures,
             (extract(epoch from now() - max(attempted_at)) * 1000)::bigint as since_latest_ms
      from auth.attempt
      where username = ${key} and not succeeded and attempted_at > now() - make_interval(secs => ${window})
        -- A success clears the account's failures before it, but never an address's.
        and id > coalesce((select max(id) from auth.attempt where username = ${key} and succeeded), 0)
    `);
    const account = Counts.parse(counts);
    const ages = z.array(z.object({ age_ms: z.coerce.number() })).parse(await tx.query(sql`
      select (extract(epoch from now() - attempted_at) * 1000)::bigint as age_ms
      from auth.attempt
      where address = ${address}::inet and not succeeded and attempted_at > now() - make_interval(secs => ${window})
      order by attempted_at desc
      limit ${limits.addressFailures}
    `));
    const delayMs = Math.max(
      accountDelayMs(limits, account.failures, account.since_latest_ms ?? 0),
      addressDelayMs(limits, ages.map((row) => row.age_ms)),
    );
    if (delayMs > 0) return { delayMs };
    // An identity column: a bigint, which the driver returns as a string.
    const [row] = z.array(z.object({ id: z.string() })).length(1).parse(await tx.query(sql`
      insert into auth.attempt (username, address, succeeded) values (${key}, ${address}::inet, false) returning id
    `));
    return { id: row!.id };
  });
  if ('delayMs' in outcome) throw new SignInThrottled(Math.ceil(outcome.delayMs / 1000));

  await auth.query(sql`delete from auth.attempt where attempted_at < now() - make_interval(secs => ${seconds(limits.retentionMs)})`);
  return {
    succeeded: async () => {
      await auth.transaction('read committed', async (tx) => {
        await tx.query(sql`delete from auth.attempt where id = ${outcome.id}`);
        await tx.query(sql`insert into auth.attempt (username, address, succeeded) values (${key}, ${address}::inet, true)`);
      });
    },
  };
}
