import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Module, Post } from '@nestjs/common';
import { listSheets, reserve, ReserveSheet, type Reservation, type Sheet } from '@spike/inventory';
import { inUnitOfWork, readInWorkspace, type Sql, type WorkspaceId } from '@spike/platform';
import { SQL } from '../database.module.ts';
import { Workspace } from '../workspace.decorator.ts';

// The one thin NestJS module wiring the framework-free inventory package (ADR 0017).
@Controller('api/v1/inventory')
class InventoryController {
  constructor(@Inject(SQL) private readonly sql: Sql) {}

  @Get('sheets')
  sheets(@Workspace() workspaceId: WorkspaceId): Promise<Sheet[]> {
    return readInWorkspace(this.sql, workspaceId, listSheets);
  }

  @Post('reservations')
  @HttpCode(201)
  reservations(@Workspace() workspaceId: WorkspaceId, @Body() body: unknown): Promise<Reservation> {
    const command = ReserveSheet.safeParse(body);
    if (!command.success) throw new BadRequestException(command.error.issues);
    return inUnitOfWork(this.sql, workspaceId, (tx) => reserve(tx, command.data));
  }
}

@Module({ controllers: [InventoryController] })
export class InventoryModule {}
