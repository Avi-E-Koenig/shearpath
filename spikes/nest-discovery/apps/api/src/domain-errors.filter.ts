import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { InsufficientFreeStock, SheetNotFound } from '@spike/inventory';
import { SerializationRetriesExhausted } from '@spike/platform';
import type { Response } from 'express';

const statuses: [new (...args: never[]) => Error, number][] = [
  [SheetNotFound, 404],
  [InsufficientFreeStock, 409],
  [SerializationRetriesExhausted, 503],
];

/** Maps the packages' plain errors to HTTP, so the packages never import NestJS. */
@Catch(SheetNotFound, InsufficientFreeStock, SerializationRetriesExhausted)
export class DomainErrorsFilter implements ExceptionFilter {
  catch(error: Error, host: ArgumentsHost) {
    const [, status] = statuses.find(([type]) => error instanceof type)!;
    host.switchToHttp().getResponse<Response>().status(status).json({ status, message: error.message });
  }
}
