import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  changePassword,
  membershipsOf,
  moveDemoSession,
  openSession,
  type Replaced,
  resolveSession,
  revokeSession,
  type Session as LiveSession,
  SessionToken,
  signIn,
  switchWorkspace,
} from '@shearpath/auth';
import { BUSINESS_ROLES } from '@shearpath/contracts';
import { activeWorkspaceNames, currentDemoWorkspace, type Database, WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { ApiProblems, ChangePasswordRequest, Session, SignInRequest, SwitchWorkspaceRequest } from '../http/dtos.ts';
import { NoDemoWorkspace, SessionRequired, WorkspaceRetired } from '../http/errors.ts';
import { cookieSession, heldRoles, LEGACY_WORKSPACE_COOKIE, SESSION_COOKIE, sessionSettings, throttleOf } from '../http/workspace.ts';
import { LiveGateway } from '../live/live.gateway.ts';

const demoView = (workspaceId: WorkspaceId): Session => ({
  workspaceId,
  account: null,
  roles: [...BUSINESS_ROLES],
  sharedDevice: false,
  mustChangePassword: false,
  workspaces: [],
});

const tokenOf = (request: Request): unknown => (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];

/**
 * Where a visitor starts, and signs in and out, changes their password and picks or switches
 * workspace (ADR 0022). A live session in a workspace that still serves requests is kept, and so
 * is a signed-in one still picking its workspace. Otherwise, a signed-in session gets 401: its
 * person signs in again. Out of demo mode, so does anyone without a live session. In demo mode, a
 * demo session whose workspace a reset retired moves to the current demo workspace, and anyone
 * else (no cookie, a forged, revoked or expired one, or the old workspace cookie) silently gets a
 * new demo session there.
 */
@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DATABASE) private readonly auth: Database,
    @Inject(LiveGateway) private readonly live: LiveGateway,
  ) {}

  /** A signed-in session as the browser sees it, with the workspaces its account may pick. */
  private async view(session: LiveSession): Promise<Session> {
    const workspaces = session.userId === null ? [] : await activeWorkspaceNames(this.db, (await membershipsOf(this.auth, session.userId)).map((m) => m.workspaceId));
    return {
      workspaceId: session.workspaceId,
      account: session.account,
      roles: session.workspaceId === null ? [] : [...heldRoles(session)],
      sharedDevice: session.sharedDevice,
      mustChangePassword: session.mustChangePassword,
      workspaces,
    };
  }

  /** Sets the cookie of a session that replaced the browser's, drops the ended ones' sockets, and shows the new one. */
  private async replaced(replaced: Replaced, response: Response): Promise<Session> {
    for (const id of replaced.revoked) this.live.disconnectSession(id);
    const { limits, secure } = sessionSettings();
    response.cookie(SESSION_COOKIE, replaced.token, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: limits.maxAgeMs });
    const session = await resolveSession(this.auth, replaced.token, limits);
    if (!session) throw new Error('a session just opened did not resolve');
    return this.view(session);
  }

  @Get()
  @ApiOkResponse({ type: Session })
  @ApiProblems(401, 503)
  @ZodSerializerDto(Session)
  async session(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[SESSION_COOKIE];
    const session = await cookieSession(this.auth, token);
    if (session?.userId && session.workspaceId === null) return this.view(session);
    if (session?.workspaceId && (await workspaceStatus(this.db, session.workspaceId)) === 'active') return this.view(session);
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
   * Signs in with a username and password, in demo mode too: a new session replacing the one the
   * browser held, in the account's workspace, or in none yet if it has several (pick one next).
   * Throttled per username and address (#181): 429 with Retry-After, alike for unknown usernames.
   */
  @Post('sign-in')
  @HttpCode(200)
  @ApiOkResponse({ type: Session })
  @ApiProblems(400, 401, 403, 429)
  @ZodSerializerDto(Session)
  async signIn(@Body() body: SignInRequest, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const active = async (ids: WorkspaceId[]) => (await activeWorkspaceNames(this.db, ids)).map((workspace) => workspace.id);
    const signedIn = await signIn(this.auth, { ...body, replacing: tokenOf(request) }, throttleOf(request), active);
    // The session it replaced ends at once, its sockets on every replica included, as at sign-out.
    return this.replaced({ token: signedIn.token, revoked: signedIn.revoked === undefined ? [] : [signedIn.revoked] }, response);
  }

  /**
   * Changes the signed-in account's password, a temporary one included: the only thing a session
   * may do while its password is temporary. Ends every session of the account, on every replica;
   * the browser gets a new one in the same workspace. A wrong current password counts as a failed
   * sign-in for the account (#181), and is throttled like one.
   */
  @Post('password')
  @HttpCode(200)
  @ApiOkResponse({ type: Session })
  @ApiProblems(400, 401, 403, 422, 429)
  @ZodSerializerDto(Session)
  async changePassword(@Body() body: ChangePasswordRequest, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const session = await cookieSession(this.auth, tokenOf(request));
    return this.replaced(await changePassword(this.auth, session, body, throttleOf(request)), response);
  }

  /**
   * Picks the session's workspace after sign-in, or switches to another one, without the password:
   * the session ends and a new one opens in that workspace, while the current one is valid.
   */
  @Post('workspace')
  @HttpCode(200)
  @ApiOkResponse({ type: Session })
  @ApiProblems(400, 401, 403, 409)
  @ZodSerializerDto(Session)
  async switchWorkspace(@Body() body: SwitchWorkspaceRequest, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<Session> {
    const token = tokenOf(request);
    const session = await cookieSession(this.auth, token);
    const workspaceId = WorkspaceId.parse(body.workspaceId);
    // Before the switch, so a refusal keeps the current session. A workspace retired in between
    // answers the new session's next request with 409, and its person switches again.
    if (session?.userId && (await workspaceStatus(this.db, workspaceId)) === 'retired') throw new WorkspaceRetired();
    return this.replaced(await switchWorkspace(this.auth, session, token, workspaceId), response);
  }

  /** Ends the browser's session at once, its open sockets included, on every replica. Always 204. */
  @Post('sign-out')
  @HttpCode(204)
  @ApiNoContentResponse()
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const revoked = await revokeSession(this.auth, tokenOf(request));
    if (revoked) this.live.disconnectSession(revoked);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}
