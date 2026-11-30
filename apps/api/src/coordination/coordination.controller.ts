import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { getInbox } from '@shearpath/coordination';
import type { Database, WorkspaceId } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runQuery } from '../http/command.ts';
import { Inbox, InboxQuery } from '../http/dtos.ts';
import { InWorkspace, Workspace } from '../http/workspace.ts';

/** Coordination's REST surface: one thin layer over the package (ADR 0017). */
@ApiTags('coordination')
@InWorkspace()
@Controller('coordination')
export class CoordinationController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A role's inbox: its alerts, newest first, narrowed to one station when named. Role switching is
   * presentation, not security (ADR 0007): the role is taken as sent.
   */
  @Get('inbox')
  @ApiOkResponse({ type: Inbox })
  @ZodSerializerDto(Inbox)
  inbox(@Workspace() workspaceId: WorkspaceId, @Query() query: InboxQuery): Promise<Inbox> {
    return runQuery(this.db, workspaceId, (tx) => getInbox(tx, query));
  }
}
