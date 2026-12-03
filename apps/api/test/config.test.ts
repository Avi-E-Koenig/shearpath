import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { sessionSettings } from '../src/http/workspace.ts';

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
