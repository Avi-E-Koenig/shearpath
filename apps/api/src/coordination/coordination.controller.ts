import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { acknowledgeTask, claimTask, getInbox, listOpenTasks } from '@shearpath/coordination';
import type { CommandTarget, Database, WorkspaceId } from '@shearpath/platform';
import type { DemoRole as BusinessRole, Role } from '@shearpath/contracts';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import { ApiProblems, Inbox, InboxQuery, OpenTaskList, Task } from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { RoleNotAllowed } from '../http/errors.ts';
import { ActingRole, ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** A business role: what tasks are addressed to. @Roles() never lets the administrator this far. */
function business(role: Role): BusinessRole {
  if (role === 'administrator') throw new RoleNotAllowed('the administrator has no tasks');
  return role;
}

/** Coordination's REST surface: one thin layer over the package (ADR 0017). */
@ApiTags('coordination')
@InWorkspace()
@Controller('coordination')
export class CoordinationController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A role's inbox, narrowed to one station when named: its open and claimed tasks, oldest first,
   * and its alerts, newest first. Only the acting role's own inbox (ADR 0022).
   */
  @Get('inbox')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: Inbox })
  @ZodSerializerDto(Inbox)
  inbox(@Workspace() workspaceId: WorkspaceId, @ActingRole() acting: Role, @Query() query: InboxQuery): Promise<Inbox> {
    if (query.role !== acting) throw new RoleNotAllowed(`the ${acting} may read only its own inbox, not the ${query.role}'s`);
    return runQuery(this.db, workspaceId, (tx) => getInbox(tx, query));
  }

  /** Every task still open or claimed, for any role, oldest first: the supervisor sees how long each has waited. */
  @Get('tasks')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: OpenTaskList })
  @ZodSerializerDto(OpenTaskList)
  openTasks(@Workspace() workspaceId: WorkspaceId): Promise<OpenTaskList> {
    return runQuery(this.db, workspaceId, listOpenTasks);
  }

  /**
   * The role's person claims a task before acting on it; a task already claimed is refused, so two
   * people can't act on it twice. It is claimed in the acting role, which must be the task's own; the
   * claimant is the demo role's fictional person (ADR 0007).
   */
  @Post('tasks/:id/claim')
  @Roles('planner', 'warehouse', 'operator')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: Task })
  @ApiProblems(404, 409)
  @ZodSerializerDto(Task)
  claim(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) taskId: string,
    @ActingRole() role: Role,
  ): Promise<Task> {
    return runCommand(this.db, workspaceId, target, { taskId, role: business(role) }, claimTask);
  }

  /**
   * The station's person acknowledges changed instructions in one action, which claims and resolves
   * the acknowledgment task; until then the revised work can't be reported. Again changes nothing.
   */
  @Post('tasks/:id/acknowledge')
  @Roles('operator')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: Task })
  @ApiProblems(404, 409)
  @ZodSerializerDto(Task)
  acknowledge(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) taskId: string,
    @ActingRole() role: Role,
  ): Promise<Task> {
    return runCommand(this.db, workspaceId, target, { taskId, role: business(role) }, acknowledgeTask);
  }
}
