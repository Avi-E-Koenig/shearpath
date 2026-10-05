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
import type { Request } from 'express';
import { IdempotencyKey } from '@spike/contracts';
import type { CommandTarget } from '@spike/platform';
import { ApiProblems, headerSchema } from './dtos.ts';

export class IdempotencyKeyRequired extends Error {
  constructor() {
    super('Commands need an Idempotency-Key header of 1 to 255 characters');
  }
}

type WithIdempotency = Request & { idempotency?: CommandTarget };

/**
 * Requires the Idempotency-Key and records where the command was sent. It can't store or
 * replay the response itself: that has to happen inside the command's transaction, or two
 * racing requests could both run. The handler passes this, with the parsed command, to
 * platform's `idempotent`, which hashes and stores them there.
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

/** Marks a command: requires the header, documents it in OpenAPI, and documents the 422. */
export const IdempotentCommand = () =>
  applyDecorators(
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      schema: headerSchema(IdempotencyKey),
    }),
    ApiProblems(422),
  );

/** The key and target the interceptor recorded; only valid on an `@IdempotentCommand()`. */
export const Idempotency = createParamDecorator((_: unknown, ctx: ExecutionContext): CommandTarget => {
  const target = ctx.switchToHttp().getRequest<WithIdempotency>().idempotency;
  if (!target) throw new Error('@Idempotency() needs @IdempotentCommand() on the same handler');
  return target;
});
