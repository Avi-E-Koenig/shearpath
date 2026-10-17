import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { IdempotencyKey } from '@shearpath/contracts';
import type { CommandTarget } from '@shearpath/platform';
import type { Request } from 'express';
import { ApiProblems, headerSchema } from './dtos.ts';
import { IdempotencyKeyRequired } from './errors.ts';

type WithIdempotency = Request & { idempotency?: CommandTarget };

/**
 * Requires the Idempotency-Key and records where the command was sent (D9). It doesn't store or
 * replay anything: that happens inside the command's unit of work, or two racing requests could
 * both run. The handler passes this target, with the parsed command, to platform's `idempotent`.
 */
@Injectable()
class IdempotencyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<WithIdempotency>();
    const key = IdempotencyKey.safeParse(request.headers['idempotency-key']);
    if (!key.success) throw new IdempotencyKeyRequired();
    // The route template, not the literal path, so a trailing slash or encoding can't change it.
    request.idempotency = { key: key.data, method: request.method, route: request.route.path, params: request.params };
    return next.handle();
  }
}

/** Marks a command: requires the header, and documents it and the 422 in OpenAPI. */
export const IdempotentCommand = () =>
  applyDecorators(
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({ name: 'Idempotency-Key', required: true, schema: headerSchema(IdempotencyKey) }),
    ApiProblems(400, 422),
  );

/** The key and target the interceptor recorded; only on an `@IdempotentCommand()` handler. */
export const Idempotency = createParamDecorator((_: unknown, ctx: ExecutionContext): CommandTarget => {
  const target = ctx.switchToHttp().getRequest<WithIdempotency>().idempotency;
  if (!target) throw new Error('@Idempotency() needs @IdempotentCommand() on the same handler');
  return target;
});
