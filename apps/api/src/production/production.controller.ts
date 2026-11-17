import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import { type CommandTarget, type Database, type WorkspaceId } from '@shearpath/platform';
import { reportCut } from '@shearpath/production';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand } from '../http/command.ts';
import { ApiProblems, ReportCutRequest, ReportCutResponse } from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { InWorkspace, Workspace } from '../http/workspace.ts';

/** Production's REST surface: one thin layer over the package's commands (ADR 0017). */
@ApiTags('production')
@InWorkspace()
@Controller('production')
export class ProductionController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Demo step 5: the operator reports the cut. The sheets are consumed once at the station's input,
   * the parts land at its output as one part group per work order, and scrap goes straight to the
   * scrap location.
   */
  @Post('reports')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: ReportCutResponse })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(ReportCutResponse)
  report(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() command: ReportCutRequest,
  ): Promise<ReportCutResponse> {
    return runCommand(this.db, workspaceId, target, command, reportCut);
  }
}
