import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { listLots, recordIntake } from '@shearpath/inventory';
import type { CommandTarget, Database, WorkspaceId } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import { ApiProblems, LotList, RecordIntakeRequest, RecordIntakeResponse } from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { InWorkspace, Workspace } from '../http/workspace.ts';

/** Inventory's REST surface: one thin layer over the package's commands and queries (ADR 0017). */
@ApiTags('inventory')
@InWorkspace()
@Controller('inventory')
export class InventoryController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Demo step 1: intake of raw sheets as a new lot at a warehouse location. */
  @Post('lots')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: RecordIntakeResponse })
  @ApiProblems(404)
  @ZodSerializerDto(RecordIntakeResponse)
  recordIntake(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() command: RecordIntakeRequest,
  ): Promise<RecordIntakeResponse> {
    return runCommand(this.db, workspaceId, target, command, recordIntake);
  }

  @Get('lots')
  @ApiOkResponse({ type: LotList })
  @ZodSerializerDto(LotList)
  lots(@Workspace() workspaceId: WorkspaceId): Promise<LotList> {
    return runQuery(this.db, workspaceId, listLots);
  }
}
