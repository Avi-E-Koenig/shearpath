import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionSettings } from '../src/http/workspace.ts';

describe('session settings', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('defaults to a Secure cookie and 12 hours', () => {
    vi.stubEnv('SESSION_COOKIE_SECURE', undefined);
    vi.stubEnv('SESSION_MAX_AGE_HOURS', undefined);
    expect(sessionSettings()).toEqual({ secure: true, maxAgeMs: 12 * 3_600_000 });
  });

  it('turns Secure off only for exactly "false", and takes the lifetime in hours', () => {
    vi.stubEnv('SESSION_COOKIE_SECURE', 'false');
    vi.stubEnv('SESSION_MAX_AGE_HOURS', '2');
    expect(sessionSettings()).toEqual({ secure: false, maxAgeMs: 2 * 3_600_000 });
    vi.stubEnv('SESSION_COOKIE_SECURE', 'no');
    expect(() => sessionSettings()).toThrow();
  });
});
