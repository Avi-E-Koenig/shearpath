import { Body, Controller, Get, Inject, Module, Post } from '@nestjs/common';
import { ApiHeader, type ApiHeaderOptions } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { listSheets, reserve } from '@spike/inventory';
import { idempotent, type IdempotentRequest, inUnitOfWork, readInWorkspace, type Sql, WorkspaceId } from '@spike/platform';
import { z } from 'zod';
import { SQL } from '../database.module.ts';
import { ApiProblems, Reservation, ReserveSheet, Sheet } from '../dtos.ts';
import { Idempotency, IdempotentCommand } from '../idempotency.ts';
import { Workspace } from '../workspace.decorator.ts';

// The one thin NestJS module wiring the framework-free inventory package (ADR 0017).
// The header's schema comes from the same zod schema the decorator parses with.
const workspaceHeader = z.toJSONSchema(WorkspaceId, { io: 'input' }) as ApiHeaderOptions['schema'];

@ApiHeader({ name: 'x-workspace-id', required: true, schema: workspaceHeader })
@ApiProblems(400)
@Controller('api/v1/inventory')
class InventoryController {
  constructor(@Inject(SQL) private readonly sql: Sql) {}

  @Get('sheets')
  @ZodResponse({ status: 200, type: [Sheet] })
  sheets(@Workspace() workspaceId: WorkspaceId) {
    return readInWorkspace(this.sql, workspaceId, listSheets);
  }

  @Post('reservations')
  @ZodResponse({ status: 201, type: Reservation })
  @ApiProblems(404, 409, 503)
  @IdempotentCommand()
  reserve(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() request: IdempotentRequest,
    @Body() command: ReserveSheet,
  ) {
    return inUnitOfWork(this.sql, workspaceId, (tx) => idempotent(tx, request, () => reserve(tx, command)));
  }
}

@Module({ controllers: [InventoryController] })
export class InventoryModule {}
