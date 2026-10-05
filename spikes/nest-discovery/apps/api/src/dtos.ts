import { applyDecorators } from '@nestjs/common';
import { ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import * as contracts from '@spike/contracts';

// nestjs-zod DTOs over the shared contracts: validation, serialization and OpenAPI
// from one schema. OpenAPI names each component after its class, hence no Dto suffix.
export class Sheet extends createZodDto(contracts.Sheet) {}
export class ReserveSheet extends createZodDto(contracts.ReserveSheet) {}
export class Reservation extends createZodDto(contracts.Reservation) {}
export class Problem extends createZodDto(contracts.Problem) {}

/** Documents error responses as problem details. */
export const ApiProblems = (...statuses: number[]) =>
  applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: 'Problem details (RFC 9457)',
        content: { 'application/problem+json': { schema: { $ref: getSchemaPath(Problem) } } },
      }),
    ),
  );
