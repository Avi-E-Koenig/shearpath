import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { type Database, resolveSession, type Session, type WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request } from 'express';
import { loadConfig } from '../config.ts';
import { DATABASE } from '../database.ts';
import { ApiProblems } from './dtos.ts';
import { WorkspaceRequired, WorkspaceRetired } from './errors.ts';

/**
 * The cookie that holds a visitor's session token (ADR 0022): random, opaque, and stored only as
 * its hash. Never a header or a query parameter.
 */
export const SESSION_COOKIE = 'shearpath_session';
/** The unsigned workspace cookie sessions replaced (ADR 0015); GET /session clears it. */
export const LEGACY_WORKSPACE_COOKIE = 'shearpath_workspace';

type WithWorkspace = Request & { workspaceId?: WorkspaceId };

/** The session's lifetime and cookie settings, from the environment. */
export function sessionSettings() {
  const config = loadConfig();
  return { maxAgeMs: config.SESSION_MAX_AGE_HOURS * 3_600_000, secure: config.SESSION_COOKIE_SECURE };
}

/** The live session a cookie names, if any: missing, malformed, unknown, revoked and expired are none. */
export function cookieSession(db: Database, token: unknown): Promise<Session | undefined> {
  return resolveSession(db, token, { maxAgeMs: sessionSettings().maxAgeMs });
}

/**
 * Resolves the request's session once, and with it the workspace (architecture.md §6): no live
 * session, or an unknown workspace, is 400 workspace-required; a retired one is 409
 * workspace-retired; either way the UI rejoins through GET /session. Row-level security backs up
 * whatever the handlers do with the workspace.
 */
@Injectable()
class WorkspaceGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WithWorkspace>();
    const session = await cookieSession(this.db, (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE]);
    if (!session) throw new WorkspaceRequired();
    const status = await workspaceStatus(this.db, session.workspaceId);
    if (status === 'unknown') throw new WorkspaceRequired();
    if (status === 'retired') throw new WorkspaceRetired();
    request.workspaceId = session.workspaceId;
    return true;
  }
}

/** Every handler in a workspace: the guard, and the cookie and its problems in OpenAPI. */
export const InWorkspace = () =>
  applyDecorators(UseGuards(WorkspaceGuard), ApiCookieAuth(SESSION_COOKIE), ApiProblems(400, 409));

/** The workspace the guard resolved. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const workspaceId = ctx.switchToHttp().getRequest<WithWorkspace>().workspaceId;
  if (!workspaceId) throw new Error('@Workspace() needs @InWorkspace() on the controller or handler');
  return workspaceId;
});
