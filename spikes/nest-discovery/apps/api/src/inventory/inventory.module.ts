import { Controller, Get, Inject, Module } from '@nestjs/common';
import { listSheets, type Sheet } from '@spike/inventory';
import { readInWorkspace, type Sql, type WorkspaceId } from '@spike/platform';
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
}

@Module({ controllers: [InventoryController] })
export class InventoryModule {}
