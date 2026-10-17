import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { currentDemoWorkspace, type Database, workspaceStatus } from '@shearpath/platform';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { ApiProblems, Session } from '../http/dtos.ts';
import { NoDemoWorkspace } from '../http/errors.ts';
import { cookieWorkspace, WORKSPACE_COOKIE } from '../http/workspace.ts';

/**
 * Where a visitor starts (ADR 0015). A cookie for a workspace that still serves requests is kept;
 * otherwise (none yet, or the workspace was retired by a demo reset) the visitor joins the current
 * demo workspace, and the cookie is set to it.
 */
@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  @ApiOkResponse({ type: Session })
  @ApiProblems(503)
  @ZodSerializerDto(Session)
  async session(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const pinned = cookieWorkspace(request);
    if (pinned && (await workspaceStatus(this.db, pinned)) === 'active') return { workspaceId: pinned };

    const workspaceId = await currentDemoWorkspace(this.db);
    if (!workspaceId) throw new NoDemoWorkspace();
    response.cookie(WORKSPACE_COOKIE, workspaceId, { httpOnly: true, sameSite: 'lax', path: '/' });
    return { workspaceId };
  }
}
