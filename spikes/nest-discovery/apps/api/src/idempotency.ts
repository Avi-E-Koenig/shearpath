import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { ApiHeader, type ApiHeaderOptions } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { IdempotencyKey } from '@spike/contracts';
import { hashRequest, type IdempotentRequest } from '@spike/platform';
import { ApiProblems } from './dtos.ts';

export class IdempotencyKeyRequired extends Error {
  constructor() {
    super('Commands need an Idempotency-Key header of 1 to 255 characters');
  }
}

type WithIdempotency = Request & { idempotency?: IdempotentRequest };

/**
 * Reads the Idempotency-Key and hashes the request. It can't store or replay the response
 * itself: that has to happen inside the command's transaction, or two racing requests could
 * both run. So the handler passes what this computes to platform's `idempotent`.
 */
@Injectable()
class IdempotencyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<WithIdempotency>();
    const key = IdempotencyKey.safeParse(request.headers['idempotency-key']);
    if (!key.success) throw new IdempotencyKeyRequired();
    request.idempotency = {
      key: key.data,
      requestHash: hashRequest(request.method, `${request.baseUrl}${request.path}`, request.body),
    };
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
      schema: z.toJSONSchema(IdempotencyKey, { io: 'input' }) as ApiHeaderOptions['schema'],
    }),
    ApiProblems(422),
  );

/** The key and request hash the interceptor computed. */
export const Idempotency = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): IdempotentRequest => ctx.switchToHttp().getRequest<WithIdempotency>().idempotency!,
);
