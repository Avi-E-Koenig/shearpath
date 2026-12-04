import { z } from 'zod';

/**
 * A stable, machine-readable error code (ADR 0012), in kebab case. Each context names its own
 * refusals, such as `insufficient-free-stock`; the API's own are listed in `apiProblemCodes`.
 */
export const ProblemCode = z.string().regex(/^[a-z]+(-[a-z]+)*$/);

export const apiProblemCodes = [
  'validation-failed',
  'bad-request',
  'not-found',
  'session-required',
  'password-change-required',
  'workspace-choice-required',
  'workspace-required',
  'workspace-retired',
  'no-demo-workspace',
  'cross-origin',
  'role-required',
  'role-not-held',
  'role-not-allowed',
  'idempotency-key-required',
  'idempotency-key-reused',
  'serialization-retries-exhausted',
  'internal-error',
] as const;

/** RFC 9457 problem details: the one error shape across the API. */
export const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: ProblemCode,
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type Problem = z.infer<typeof Problem>;

/** Every command carries one (ADR 0012): a client-chosen key, unique per intended effect. */
export const IdempotencyKey = z.string().min(1).max(255);
