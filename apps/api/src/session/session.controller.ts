import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { moveDemoSession, openSession, resolveSession, revokeSession, type Session as LiveSession, SessionToken, signIn } from '@shearpath/auth';
import { BUSINESS_ROLES } from '@shearpath/contracts';
import { currentDemoWorkspace, type Database, type WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { ApiProblems, Session, SignInRequest } from '../http/dtos.ts';
import { NoDemoWorkspace, SessionRequired } from '../http/errors.ts';
import { cookieSession, heldRoles, LEGACY_WORKSPACE_COOKIE, SESSION_COOKIE, sessionSettings } from '../http/workspace.ts';
import { LiveGateway } from '../live/live.gateway.ts';

const view = (session: LiveSession): Session => ({
  workspaceId: session.workspaceId,
  account: session.account,
  roles: [...heldRoles(session)],
  sharedDevice: session.sharedDevice,
});

const demoView = (workspaceId: WorkspaceId): Session => ({ workspaceId, account: null, roles: [...BUSINESS_ROLES], sharedDevice: false });

/**
 * Where a visitor starts, and signs in and out (ADR 0022). A live session in a workspace that still
 * serves requests is kept. Otherwise, a signed-in session gets 401: its person signs in again. Out
 * of demo mode, so does anyone without a live session. In demo mode, a demo session whose workspace
 * a reset retired moves to the current demo workspace, and anyone else (no cookie, a forged,
 * revoked or expired one, or the old workspace cookie) silently gets a new demo session there.
 */
@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DATABASE) private readonly auth: Database,
    @Inject(LiveGateway) private readonly live: LiveGateway,
  ) {}

  @Get()
  @ApiOkResponse({ type: Session })
  @ApiProblems(401, 503)
  @ZodSerializerDto(Session)
  async session(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[SESSION_COOKIE];
    const session = await cookieSession(this.auth, token);
    if (session && (await workspaceStatus(this.db, session.workspaceId)) === 'active') return view(session);
    // A signed-in session never lands in the demo: its workspace is retired or unknown.
    if (session?.userId) throw new SessionRequired();

    const { limits, secure, demoMode } = sessionSettings();
    if (!demoMode) throw new SessionRequired();
    const workspaceId = await currentDemoWorkspace(this.db);
    if (!workspaceId) throw new NoDemoWorkspace();
    if (session && (await moveDemoSession(this.auth, SessionToken.parse(token), workspaceId))) return demoView(workspaceId);
    const fresh = await openSession(this.auth, { workspaceId, sharedDevice: false });
    response.cookie(SESSION_COOKIE, fresh, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: limits.maxAgeMs });
    if (cookies?.[LEGACY_WORKSPACE_COOKIE] !== undefined) response.clearCookie(LEGACY_WORKSPACE_COOKIE, { path: '/' });
    return demoView(workspaceId);
  }

  /**
   * Signs in with a username and password, in demo mode too: a new session in the account's
   * workspace, replacing the one the browser held. Throttling comes in #181.
   */
  @Post('sign-in')
  @HttpCode(200)
  @ApiOkResponse({ type: Session })
  @ApiProblems(400, 401, 403, 409)
  @ZodSerializerDto(Session)
  async signIn(@Body() body: SignInRequest, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const previous = (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
    const signedIn = await signIn(this.auth, { ...body, replacing: previous });
    const { limits, secure } = sessionSettings();
    response.cookie(SESSION_COOKIE, signedIn.token, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: limits.maxAgeMs });
    const session = await resolveSession(this.auth, signedIn.token, limits);
    if (!session) throw new Error('a session just opened did not resolve');
    return view(session);
  }

  /** Ends the browser's session at once, its open sockets included, on every replica. Always 204. */
  @Post('sign-out')
  @HttpCode(204)
  @ApiNoContentResponse()
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const revoked = await revokeSession(this.auth, (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE]);
    if (revoked) this.live.disconnectSession(revoked);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}
