import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import type { ZodError } from 'zod';
import type { Problem, ProblemCode } from '@spike/contracts';
import { InsufficientFreeStock, SheetNotFound } from '@spike/inventory';
import { IdempotencyKeyReused, SerializationRetriesExhausted } from '@spike/platform';
import { IdempotencyKeyRequired } from './idempotency.ts';
import { WorkspaceRequired } from './workspace.decorator.ts';

const domainErrorProblems: [new (...args: never[]) => Error, number, ProblemCode][] = [
  [WorkspaceRequired, 400, 'workspace-required'],
  [IdempotencyKeyRequired, 400, 'idempotency-key-required'],
  [IdempotencyKeyReused, 422, 'idempotency-key-reused'],
  [SheetNotFound, 404, 'sheet-not-found'],
  [InsufficientFreeStock, 409, 'insufficient-free-stock'],
  [SerializationRetriesExhausted, 503, 'serialization-retries-exhausted'],
];

function toProblem(error: unknown): Problem {
  const problem = (status: number, code: ProblemCode, detail?: string): Problem => ({
    type: `/problems/${code}`,
    title: code.replaceAll('-', ' '),
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
  });

  if (error instanceof ZodValidationException) {
    const issues = (error.getZodError() as ZodError).issues;
    return {
      ...problem(400, 'validation-failed', 'The request does not match its schema'),
      errors: issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  const match = domainErrorProblems.find(([type]) => error instanceof type);
  if (match) return problem(match[1], match[2], (error as Error).message);
  if (error instanceof HttpException) {
    // Framework errors, such as malformed JSON (400) or an unknown route (404), keep their status.
    const status = error.getStatus();
    if (status === 404) return problem(404, 'not-found');
    if (status < 500) return problem(status, 'bad-request', error.message);
  }
  return problem(500, 'internal-error');
}

/** Every error leaves the API as problem details, so the packages' errors never import NestJS. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const body = toProblem(error);
    if (body.status >= 500) this.logger.error(error);
    host.switchToHttp().getResponse<Response>().status(body.status).type('application/problem+json').json(body);
  }
}
