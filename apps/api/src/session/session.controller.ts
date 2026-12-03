import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { moveDemoSession, openSession, SessionToken } from '@shearpath/auth';
import { currentDemoWorkspace, type Database, workspaceStatus } from '@shearpath/platform';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { ApiProblems, Session } from '../http/dtos.ts';
import { NoDemoWorkspace } from '../http/errors.ts';
import { cookieSession, LEGACY_WORKSPACE_COOKIE, SESSION_COOKIE, sessionSettings } from '../http/workspace.ts';

/**
 * Where a visitor starts (ADR 0022). Demo mode is the only way in: a live session in a workspace
 * that still serves requests is kept; a live session whose workspace a demo reset retired moves to
 * the current demo workspace; anything else (no cookie, a forged, revoked or expired one, or the
 * old workspace cookie) silently gets a new session there.
 */
@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DATABASE) private readonly auth: Database,
  ) {}

  @Get()
  @ApiOkResponse({ type: Session })
  @ApiProblems(503)
  @ZodSerializerDto(Session)
  async session(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[SESSION_COOKIE];
    const session = await cookieSession(this.auth, token);
    if (session && (await workspaceStatus(this.db, session.workspaceId)) === 'active') return { workspaceId: session.workspaceId };

    const workspaceId = await currentDemoWorkspace(this.db);
    if (!workspaceId) throw new NoDemoWorkspace();
    // A demo session follows the reset. A signed-in session isn't moved into the demo; sign-in
    // (#180) answers it with 401 instead, and until then it gets a new demo session below.
    if (session && (await moveDemoSession(this.auth, SessionToken.parse(token), workspaceId))) return { workspaceId };
    const { maxAgeMs, secure } = sessionSettings();
    const fresh = await openSession(this.auth, { workspaceId, sharedDevice: false });
    response.cookie(SESSION_COOKIE, fresh, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: maxAgeMs });
    if (cookies?.[LEGACY_WORKSPACE_COOKIE] !== undefined) response.clearCookie(LEGACY_WORKSPACE_COOKIE, { path: '/' });
    return { workspaceId };
  }
}
