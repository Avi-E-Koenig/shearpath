import { describe, expect, it } from 'vitest';
import { ApiError, failureMessage, toApiError } from './problem';

describe('toApiError', () => {
  it("shows a refusal's detail and keeps its status and code", () => {
    const error = toApiError(429, { type: 'about:blank', title: 'Too Many Requests', status: 429, code: 'sign-in-throttled', detail: 'too many failed attempts; try again later' });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: 'sign-in-throttled', message: 'too many failed attempts; try again later' });
  });

  it('falls back to the title, then to the status, when the body says less', () => {
    expect(toApiError(403, { title: 'Forbidden' }).message).toBe('Forbidden');
    expect(toApiError(502, undefined)).toMatchObject({ code: 'error', message: 'request failed (502)' });
    expect(toApiError(500, 'Bad Gateway').message).toBe('request failed (500)');
  });
});

describe('failureMessage', () => {
  it("uses a refusal's words, and the fallback for anything else", () => {
    expect(failureMessage(new ApiError(401, 'sign-in-failed', 'the username or password is wrong'), 'try again')).toBe('the username or password is wrong');
    expect(failureMessage(new TypeError('Failed to fetch'), 'signing in failed; try again')).toBe('signing in failed; try again');
  });
});
