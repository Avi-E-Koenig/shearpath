import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { SignInThrottled } from '@shearpath/auth';
import type { Problem } from '@shearpath/contracts';
import { DomainRefusal, IdempotencyKeyReused, SerializationRetriesExhausted } from '@shearpath/platform';
import type { Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import type { ZodError } from 'zod';
import {
  CrossOrigin,
  IdempotencyKeyRequired,
  NoDemoWorkspace,
  RoleNotAllowed,
  RoleNotHeld,
  RoleRequired,
  PasswordChangeRequired,
  SessionRequired,
  WorkspaceChoiceRequired,
  WorkspaceRequired,
  WorkspaceRetired,
} from './errors.ts';

const problem = (status: number, code: string, detail?: string): Problem => ({
  type: `/problems/${code}`,
  title: code.replaceAll('-', ' '),
  status,
  code,
  ...(detail === undefined ? {} : { detail }),
});

const known: [new (...args: never[]) => Error, number, string][] = [
  [WorkspaceRequired, 400, 'workspace-required'],
  [IdempotencyKeyRequired, 400, 'idempotency-key-required'],
  [SessionRequired, 401, 'session-required'],
  [CrossOrigin, 403, 'cross-origin'],
  [RoleRequired, 403, 'role-required'],
  [RoleNotHeld, 403, 'role-not-held'],
  [RoleNotAllowed, 403, 'role-not-allowed'],
  [PasswordChangeRequired, 403, 'password-change-required'],
  [WorkspaceChoiceRequired, 403, 'workspace-choice-required'],
  [WorkspaceRetired, 409, 'workspace-retired'],
  [IdempotencyKeyReused, 422, 'idempotency-key-reused'],
  [NoDemoWorkspace, 503, 'no-demo-workspace'],
  [SerializationRetriesExhausted, 503, 'serialization-retries-exhausted'],
];

/** The problem for any error a request can end with (architecture.md §6). */
export function toProblem(error: unknown): Problem {
  if (error instanceof DomainRefusal) return problem(error.refusal.status, error.refusal.code, error.refusal.detail);
  if (error instanceof ZodValidationException) {
    const issues = (error.getZodError() as ZodError).issues;
    return {
      ...problem(400, 'validation-failed', 'the request does not match its schema'),
      errors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
  }
  const match = known.find(([type]) => error instanceof type);
  if (match) return problem(match[1], match[2], (error as Error).message);
  if (error instanceof HttpException) {
    // Framework errors, such as malformed JSON (400) or an unknown route (404), keep their status.
    const status = error.getStatus();
    if (status === 404) return problem(404, 'not-found');
    if (status < 500) return problem(status, 'bad-request', error.message);
  }
  return problem(500, 'internal-error');
}

/**
 * What of an unexpected error goes to the log: its message and stack, never the rest. A PostgreSQL
 * error's `detail` can quote a failing row, and an account's row holds a password hash (#184). Its
 * `cause` chain is kept the same way, name and message only (#198), so a SerializationRetriesExhausted
 * still shows the PostgreSQL error behind it.
 */
export function loggable(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return error;
  const logged = new Error(error.message);
  logged.name = error.name;
  if (depth === 0) logged.stack = error.stack;
  else logged.stack = `${error.name}: ${error.message}`;
  if (error.cause !== undefined && depth < 5) {
    logged.cause = error.cause instanceof Error ? loggable(error.cause, depth + 1) : '(not an Error)';
  }
  return logged;
}

/** Every error leaves the API as problem details, so the packages never import NestJS. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const body = toProblem(error);
    if (body.status >= 500) this.logger.error(loggable(error));
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof SignInThrottled) response.setHeader('Retry-After', String(error.retryAfterSeconds));
    response.status(body.status).type('application/problem+json').json(body);
  }
}
