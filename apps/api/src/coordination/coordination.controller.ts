import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { acknowledgeTask, claimTask, getInbox, listOpenTasks } from '@shearpath/coordination';
import type { CommandTarget, Database, WorkspaceId } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import { ApiProblems, ClaimTaskRequest, Inbox, InboxQuery, OpenTaskList, Task } from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { InWorkspace, Workspace } from '../http/workspace.ts';

/** Coordination's REST surface: one thin layer over the package (ADR 0017). */
@ApiTags('coordination')
@InWorkspace()
@Controller('coordination')
export class CoordinationController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A role's inbox, narrowed to one station when named: its open and claimed tasks, oldest first,
   * and its alerts, newest first. Role switching is
   * presentation, not security (ADR 0007): the role is taken as sent.
   */
  @Get('inbox')
  @ApiOkResponse({ type: Inbox })
  @ZodSerializerDto(Inbox)
  inbox(@Workspace() workspaceId: WorkspaceId, @Query() query: InboxQuery): Promise<Inbox> {
    return runQuery(this.db, workspaceId, (tx) => getInbox(tx, query));
  }

  /** Every task still open or claimed, for any role, oldest first: the supervisor sees how long each has waited. */
  @Get('tasks')
  @ApiOkResponse({ type: OpenTaskList })
  @ZodSerializerDto(OpenTaskList)
  openTasks(@Workspace() workspaceId: WorkspaceId): Promise<OpenTaskList> {
    return runQuery(this.db, workspaceId, listOpenTasks);
  }

  /**
   * The role's person claims a task before acting on it; a task already claimed is refused, so two
   * people can't act on it twice. The claimant is the demo role's fictional person (ADR 0007).
   */
  @Post('tasks/:id/claim')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: Task })
  @ApiProblems(404, 409)
  @ZodSerializerDto(Task)
  claim(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) taskId: string,
    @Body() body: ClaimTaskRequest,
  ): Promise<Task> {
    return runCommand(this.db, workspaceId, target, { taskId, role: body.role }, claimTask);
  }

  /**
   * The station's person acknowledges changed instructions in one action, which claims and resolves
   * the acknowledgment task; until then the revised work can't be reported. Again changes nothing.
   */
  @Post('tasks/:id/acknowledge')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: Task })
  @ApiProblems(404, 409)
  @ZodSerializerDto(Task)
  acknowledge(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) taskId: string,
    @Body() body: ClaimTaskRequest,
  ): Promise<Task> {
    return runCommand(this.db, workspaceId, target, { taskId, role: body.role }, acknowledgeTask);
  }
}
