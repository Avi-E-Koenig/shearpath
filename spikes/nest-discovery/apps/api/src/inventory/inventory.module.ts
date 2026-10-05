import { Body, Controller, Get, Inject, Module, Post } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { listSheets, reserve } from '@spike/inventory';
import { type CommandTarget, idempotent, inUnitOfWork, readInWorkspace, type Sql, WorkspaceId } from '@spike/platform';
import { SQL } from '../database.module.ts';
import { ApiProblems, headerSchema, Reservation, ReserveSheet, Sheet } from '../dtos.ts';
import { Idempotency, IdempotentCommand } from '../idempotency.ts';
import { Workspace } from '../workspace.decorator.ts';

// The one thin NestJS module wiring the framework-free inventory package (ADR 0017).
@ApiHeader({ name: 'x-workspace-id', required: true, schema: headerSchema(WorkspaceId) })
// Every operation can fail validation (400) or hit an unexpected error (500, `internal-error`).
@ApiProblems(400, 500)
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
    @Idempotency() target: CommandTarget,
    @Body() command: ReserveSheet,
  ) {
    return inUnitOfWork(this.sql, workspaceId, (tx) => idempotent(tx, target, command, (c) => reserve(tx, c)));
  }
}

@Module({ controllers: [InventoryController] })
export class InventoryModule {}
