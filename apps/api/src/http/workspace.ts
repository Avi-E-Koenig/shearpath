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
import { type Database, WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request } from 'express';
import { DATABASE } from '../database.ts';
import { ApiProblems } from './dtos.ts';
import { WorkspaceRequired, WorkspaceRetired } from './errors.ts';

/** The cookie that pins a visitor to a workspace (ADR 0015). Never a header or a query parameter. */
export const WORKSPACE_COOKIE = 'shearpath_workspace';

type WithWorkspace = Request & { workspaceId?: WorkspaceId };

/** The cookie's workspace, if the cookie holds a well-formed id. */
export function cookieWorkspace(request: Request): WorkspaceId | undefined {
  const parsed = WorkspaceId.safeParse((request.cookies as Record<string, unknown> | undefined)?.[WORKSPACE_COOKIE]);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Resolves the request's workspace once, from the cookie (architecture.md §6): missing or unknown
 * is 400 workspace-required, retired is 409 workspace-retired, so the UI rejoins through
 * GET /session. Row-level security backs up whatever the handlers do with it.
 */
@Injectable()
class WorkspaceGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WithWorkspace>();
    const workspaceId = cookieWorkspace(request);
    if (!workspaceId) throw new WorkspaceRequired();
    const status = await workspaceStatus(this.db, workspaceId);
    if (status === 'unknown') throw new WorkspaceRequired();
    if (status === 'retired') throw new WorkspaceRetired();
    request.workspaceId = workspaceId;
    return true;
  }
}

/** Every handler in a workspace: the guard, and the cookie and its problems in OpenAPI. */
export const InWorkspace = () =>
  applyDecorators(UseGuards(WorkspaceGuard), ApiCookieAuth(WORKSPACE_COOKIE), ApiProblems(400, 409));

/** The workspace the guard resolved. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const workspaceId = ctx.switchToHttp().getRequest<WithWorkspace>().workspaceId;
  if (!workspaceId) throw new Error('@Workspace() needs @InWorkspace() on the controller or handler');
  return workspaceId;
});
