import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiCookieAuth, ApiHeader } from '@nestjs/swagger';
import { ACTING_ROLE_HEADER, BUSINESS_ROLES, Role } from '@shearpath/contracts';
import { resolveSession, type Session } from '@shearpath/auth';
import { type Database, type WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request } from 'express';
import { loadConfig } from '../config.ts';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { ApiProblems } from './dtos.ts';
import { RoleNotAllowed, RoleNotHeld, RoleRequired, WorkspaceRequired, WorkspaceRetired } from './errors.ts';

/**
 * The cookie that holds a visitor's session token (ADR 0022): random, opaque, and stored only as
 * its hash. Never a header or a query parameter.
 */
export const SESSION_COOKIE = 'shearpath_session';
/** The unsigned workspace cookie sessions replaced (ADR 0015); GET /session clears it. */
export const LEGACY_WORKSPACE_COOKIE = 'shearpath_workspace';

type WithWorkspace = Request & { workspaceId?: WorkspaceId; actingRole?: Role };

/** The session's lifetime and cookie settings, from the environment. */
export function sessionSettings() {
  const config = loadConfig();
  return { maxAgeMs: config.SESSION_MAX_AGE_HOURS * 3_600_000, secure: config.SESSION_COOKIE_SECURE };
}

/** The live session a cookie names, if any: missing, malformed, unknown, revoked and expired are none. `auth` is the shearpath_auth pool. */
export function cookieSession(auth: Database, token: unknown): Promise<Session | undefined> {
  return resolveSession(auth, token, { maxAgeMs: sessionSettings().maxAgeMs });
}

/**
 * The roles a session holds. A demo session (no user) holds the four business roles and not the
 * administrator, so role switching works as before (ADR 0022). Accounts' memberships come in #179.
 */
export function heldRoles(session: Session): readonly Role[] {
  return session.userId === null ? BUSINESS_ROLES : [];
}

const ROLES = Symbol('roles');

/**
 * The roles that may call a handler (#176's role table). Every handler in a workspace declares
 * them: the guard refuses to serve one that doesn't, so a new endpoint can't be open by omission.
 */
export const Roles = (...roles: Role[]) =>
  applyDecorators(
    SetMetadata(ROLES, roles),
    ApiHeader({ name: ACTING_ROLE_HEADER, required: true, description: `the role this request acts in: ${roles.join(', ')}`, schema: { type: 'string', enum: [...roles] } }),
    ApiProblems(403),
  );

/** Any business role: reads. */
export const ANY_BUSINESS_ROLE = BUSINESS_ROLES;

/**
 * Resolves the request's session once, and with it the workspace (architecture.md §6): no live
 * session, or an unknown workspace, is 400 workspace-required; a retired one is 409
 * workspace-retired; either way the UI rejoins through GET /session. Row-level security backs up
 * whatever the handlers do with the workspace.
 */
@Injectable()
class WorkspaceGuard implements CanActivate {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DATABASE) private readonly auth: Database,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WithWorkspace>();
    const session = await cookieSession(this.auth, (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE]);
    if (!session) throw new WorkspaceRequired();
    const status = await workspaceStatus(this.db, session.workspaceId);
    if (status === 'unknown') throw new WorkspaceRequired();
    if (status === 'retired') throw new WorkspaceRetired();
    const allowed = this.reflector.get<Role[] | undefined>(ROLES, context.getHandler());
    if (!allowed) throw new Error(`${context.getClass().name}.${context.getHandler().name} declares no @Roles()`);
    // Then the acting role (ADR 0022): named, held by the session, and allowed here, in that order.
    const acting = Role.safeParse(request.headers[ACTING_ROLE_HEADER.toLowerCase()]);
    if (!acting.success) throw new RoleRequired();
    if (!heldRoles(session).includes(acting.data)) throw new RoleNotHeld(acting.data);
    if (!allowed.includes(acting.data)) throw new RoleNotAllowed(`the ${acting.data} may not do this; only ${allowed.join(' or ')}`);
    request.workspaceId = session.workspaceId;
    request.actingRole = acting.data;
    return true;
  }
}

/** Every handler in a workspace: the guard, and the cookie and its problems in OpenAPI. */
export const InWorkspace = () =>
  applyDecorators(UseGuards(WorkspaceGuard), ApiCookieAuth(SESSION_COOKIE), ApiProblems(400, 409));

/** The role the request acts in, which the guard checked. */
export const ActingRole = createParamDecorator((_: unknown, ctx: ExecutionContext): Role => {
  const role = ctx.switchToHttp().getRequest<WithWorkspace>().actingRole;
  if (!role) throw new Error('@ActingRole() needs @InWorkspace() on the controller or handler');
  return role;
});

/** The workspace the guard resolved. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const workspaceId = ctx.switchToHttp().getRequest<WithWorkspace>().workspaceId;
  if (!workspaceId) throw new Error('@Workspace() needs @InWorkspace() on the controller or handler');
  return workspaceId;
});
