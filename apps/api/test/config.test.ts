import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';
import type { Request } from 'express';
import { sessionSettings, throttleOf } from '../src/http/workspace.ts';

describe('session settings', () => {
  afterEach(() => vi.unstubAllEnvs());

  const unset = (...names: string[]) => names.forEach((name) => vi.stubEnv(name, undefined));

  it('defaults to a Secure cookie, 12 hours, 15 idle minutes and demo mode off', () => {
    unset('SESSION_COOKIE_SECURE', 'SESSION_MAX_AGE_HOURS', 'SESSION_IDLE_MINUTES', 'DEMO_MODE');
    expect(sessionSettings()).toEqual({ secure: true, limits: { maxAgeMs: 12 * 3_600_000, idleMs: 15 * 60_000 }, demoMode: false });
  });

  it('turns Secure off and demo mode on only for exactly "false" and "true", and takes the lifetimes in hours and minutes', () => {
    vi.stubEnv('SESSION_COOKIE_SECURE', 'false');
    vi.stubEnv('SESSION_MAX_AGE_HOURS', '2');
    vi.stubEnv('SESSION_IDLE_MINUTES', '5');
    vi.stubEnv('DEMO_MODE', 'true');
    expect(sessionSettings()).toEqual({ secure: false, limits: { maxAgeMs: 2 * 3_600_000, idleMs: 5 * 60_000 }, demoMode: true });
    vi.stubEnv('SESSION_COOKIE_SECURE', 'no');
    expect(() => sessionSettings()).toThrow();
    vi.stubEnv('SESSION_COOKIE_SECURE', 'false');
    vi.stubEnv('DEMO_MODE', 'yes');
    expect(() => sessionSettings()).toThrow();
  });
});

describe('sign-in throttling settings (#181)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const request = { ip: '203.0.113.9', socket: {} } as Request;
  const NAMES = ['SIGN_IN_WINDOW_MINUTES', 'SIGN_IN_ACCOUNT_FAILURES', 'SIGN_IN_ADDRESS_FAILURES', 'SIGN_IN_BASE_DELAY_SECONDS', 'SIGN_IN_MAX_DELAY_MINUTES', 'SIGN_IN_ATTEMPT_RETENTION_HOURS'];

  it("defaults to #176's values: 5 per account and 30 per address in 15 minutes, 1 to 15 minutes' delay, pruned after a day", () => {
    NAMES.forEach((name) => vi.stubEnv(name, undefined));
    expect(throttleOf(request)).toEqual({
      address: '203.0.113.9',
      limits: { windowMs: 15 * 60_000, accountFailures: 5, addressFailures: 30, baseDelayMs: 60_000, maxDelayMs: 15 * 60_000, retentionMs: 24 * 3_600_000 },
    });
  });

  it('takes every value from the environment, and refuses a count that is not a positive whole number', () => {
    ['10', '3', '50', '30', '5', '48'].forEach((value, i) => vi.stubEnv(NAMES[i]!, value));
    expect(throttleOf(request).limits).toEqual({ windowMs: 10 * 60_000, accountFailures: 3, addressFailures: 50, baseDelayMs: 30_000, maxDelayMs: 5 * 60_000, retentionMs: 48 * 3_600_000 });
    vi.stubEnv('SIGN_IN_ACCOUNT_FAILURES', '0');
    expect(() => throttleOf(request)).toThrow();
    vi.stubEnv('SIGN_IN_ACCOUNT_FAILURES', '2.5');
    expect(() => throttleOf(request)).toThrow();
  });

  it('trusts one proxy hop for the client address unless told otherwise', () => {
    vi.stubEnv('TRUST_PROXY_HOPS', undefined);
    expect(loadConfig().TRUST_PROXY_HOPS).toBe(1);
    vi.stubEnv('TRUST_PROXY_HOPS', '0');
    expect(loadConfig().TRUST_PROXY_HOPS).toBe(0);
  });
});

describe('demo mode in prod (ADR 0022)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is refused, by SHEARPATH_ENV or by the database name', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('SHEARPATH_ENV', 'prod');
    expect(() => loadConfig()).toThrow(/prod refuses to start with DEMO_MODE on/);
    vi.stubEnv('SHEARPATH_ENV', 'staging');
    vi.stubEnv('DB_NAME', 'shearpath_prod');
    expect(() => loadConfig()).toThrow(/prod refuses to start with DEMO_MODE on/);
  });

  it('is allowed elsewhere, and prod is allowed with it off', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('SHEARPATH_ENV', 'staging');
    vi.stubEnv('DB_NAME', 'shearpath_staging');
    expect(loadConfig().DEMO_MODE).toBe(true);
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('SHEARPATH_ENV', 'prod');
    vi.stubEnv('DB_NAME', 'shearpath_prod');
    expect(loadConfig().DEMO_MODE).toBe(false);
  });
});

describe("the solver workers' memory (#125)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it('takes any size Compose reads, and refuses to start with one it wouldn’t', () => {
    for (const size of ['2560m', '2g', '2gb', '1024MB', String(2 ** 31)]) {
      vi.stubEnv('SOLVER_WORKER_MEMORY', size);
      expect(loadConfig().SOLVER_WORKER_MEMORY).toBe(size);
    }
    vi.stubEnv('SOLVER_WORKER_MEMORY', 'lots');
    expect(() => loadConfig()).toThrow(/SOLVER_WORKER_MEMORY/);
  });
});
