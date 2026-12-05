import type { components } from './schema.gen';

/** The api's refusals and failures (RFC 9457), as openapi.json defines them. */
export type Problem = components['schemas']['Problem'];

/** A refusal or failure as problem details: shown to the person as its message, the problem's `detail`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(detail);
    this.name = 'ApiError';
  }
}

/** The error for a failed response's status and body; a body that isn't problem details still gets a message. */
export function toApiError(status: number, body: unknown): ApiError {
  const problem = (typeof body === 'object' && body !== null ? body : {}) as Partial<Problem>;
  return new ApiError(status, problem.code ?? 'error', problem.detail ?? problem.title ?? `request failed (${status})`);
}

/** What a person reads for a failure: a refusal's own words, or a generic line for anything else. */
export const failureMessage = (failure: unknown, fallback: string) => (failure instanceof ApiError ? failure.message : fallback);
