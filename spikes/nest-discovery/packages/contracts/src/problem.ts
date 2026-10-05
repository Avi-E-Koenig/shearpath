import { z } from 'zod';

/** Stable, machine-readable error codes (ADR 0012). */
export const ProblemCode = z.enum([
  'validation-failed',
  'bad-request',
  'workspace-required',
  'idempotency-key-required',
  'idempotency-key-reused',
  'sheet-not-found',
  'insufficient-free-stock',
  'serialization-retries-exhausted',
  'not-found',
  'internal-error',
]);
export type ProblemCode = z.infer<typeof ProblemCode>;

/** RFC 9457 problem details, the one error shape across the API. */
export const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: ProblemCode,
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type Problem = z.infer<typeof Problem>;
