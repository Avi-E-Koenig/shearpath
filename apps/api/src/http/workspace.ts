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
import { ACTING_ROLE_HEADER, type Actor, BUSINESS_ROLES, demoActor, Role } from '@shearpath/contracts';
import { type Administrator, resolveSession, type Session, type Throttle } from '@shearpath/auth';
import { type Database, type WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Request } from 'express';
import { loadConfig } from '../config.ts';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { ApiProblems } from './dtos.ts';
import {
  PasswordChangeRequired,
  RoleNotAllowed,
  RoleNotHeld,
  RoleRequired,
  SessionRequired,
  WorkspaceChoiceRequired,
  WorkspaceRequired,
  WorkspaceRetired,
} from './errors.ts';

/**
 * The cookie that holds a visitor's session token (ADR 0022): random, opaque, and stored only as
 * its hash. Never a header or a query parameter.
 */
export const SESSION_COOKIE = 'shearpath_session';
/** The unsigned workspace cookie sessions replaced (ADR 0015); GET /session clears it. */
export const LEGACY_WORKSPACE_COOKIE = 'shearpath_workspace';

type WithWorkspace = Request & { workspaceId?: WorkspaceId; actingRole?: Role; session?: Session };

/** The session's lifetimes, cookie settings and mode, from the environment. */
export function sessionSettings() {
  const config = loadConfig();
  return {
    limits: { maxAgeMs: config.SESSION_MAX_AGE_HOURS * 3_600_000, idleMs: config.SESSION_IDLE_MINUTES * 60_000 },
    secure: config.SESSION_COOKIE_SECURE,
    demoMode: config.DEMO_MODE,
  };
}

/** Where a sign-in or password check comes from, and the throttling limits it meets (#181). */
export function throttleOf(request: Request): Throttle {
  const config = loadConfig();
  return {
    address: request.ip ?? request.socket.remoteAddress ?? '0.0.0.0',
    limits: {
      windowMs: config.SIGN_IN_WINDOW_MINUTES * 60_000,
      accountFailures: config.SIGN_IN_ACCOUNT_FAILURES,
      addressFailures: config.SIGN_IN_ADDRESS_FAILURES,
      baseDelayMs: config.SIGN_IN_BASE_DELAY_SECONDS * 1000,
      maxDelayMs: config.SIGN_IN_MAX_DELAY_MINUTES * 60_000,
      retentionMs: config.SIGN_IN_ATTEMPT_RETENTION_HOURS * 3_600_000,
    },
  };
}

/**
 * The live session a cookie names, if any: missing, malformed, unknown, revoked, expired, idle and
 * a disabled account's are none, and so is a demo session (no account) out of demo mode. `auth` is
 * the shearpath_auth pool. A socket's check passes `touch: false`: an open socket isn't use, so a
 * shared device still idles out.
 */
export async function cookieSession(auth: Database, token: unknown, options?: { touch?: boolean }): Promise<Session | undefined> {
  const { limits, demoMode } = sessionSettings();
  const session = await resolveSession(auth, token, limits, options);
  return session && (demoMode || session.userId !== null) ? session : undefined;
}

/**
 * The roles a session holds. A demo session (no user) holds the four business roles and not the
 * administrator, so role switching works as before; a signed-in one, its account's roles in the
 * session's workspace (ADR 0022).
 */
export function heldRoles(session: Session): readonly Role[] {
  return session.roles ?? BUSINESS_ROLES;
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
 * Resolves the request's session once, and with it the workspace (architecture.md §6). No live
 * session is 401 session-required out of demo mode (sign in), and 400 workspace-required in it
 * (GET /session hands out one); a signed-in session on an unknown workspace is 401 too. A retired
 * workspace is 409 workspace-retired, and the UI goes back through GET /session. Row-level
 * security backs up whatever the handlers do with the workspace.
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
    if (!session) throw sessionSettings().demoMode ? new WorkspaceRequired() : new SessionRequired();
    // A temporary password, then a workspace to pick: until both are done, nothing else (#182).
    if (session.mustChangePassword) throw new PasswordChangeRequired();
    if (session.workspaceId === null) throw new WorkspaceChoiceRequired();
    const status = await workspaceStatus(this.db, session.workspaceId);
    if (status === 'unknown') throw session.userId === null ? new WorkspaceRequired() : new SessionRequired();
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
    request.session = session;
    return true;
  }
}

/** Every handler in a workspace: the guard, and the cookie and its problems in OpenAPI. */
export const InWorkspace = () =>
  applyDecorators(UseGuards(WorkspaceGuard), ApiCookieAuth(SESSION_COOKIE), ApiProblems(400, 401, 403, 409));

/** The role the request acts in, which the guard checked. */
export const ActingRole = createParamDecorator((_: unknown, ctx: ExecutionContext): Role => {
  const role = ctx.switchToHttp().getRequest<WithWorkspace>().actingRole;
  if (!role) throw new Error('@ActingRole() needs @InWorkspace() on the controller or handler');
  return role;
});

/**
 * Who acts (#183): the acting role and the person, as history records them. Signed in, the
 * account's id and display name; a demo visitor has no user id and is the role's fictional person.
 * Only business roles act on business records; @Roles() never lets the administrator this far.
 */
export const ActingActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const { actingRole: role, session } = ctx.switchToHttp().getRequest<WithWorkspace>();
  if (!role || !session) throw new Error('@ActingActor() needs @InWorkspace() on the controller or handler');
  if (role === 'administrator') throw new RoleNotAllowed('the administrator acts on no business record');
  return session.account ? { role, name: session.account.displayName, userId: session.userId } : demoActor(role);
});

/**
 * The administrator acting (#184): the workspace their session is in, their account's id and
 * display name. Only a signed-in session holds the administrator role, so there always is an account.
 */
export const ActingAdministrator = createParamDecorator((_: unknown, ctx: ExecutionContext): Administrator => {
  const { actingRole: role, session, workspaceId } = ctx.switchToHttp().getRequest<WithWorkspace>();
  if (!role || !session || !workspaceId) throw new Error('@ActingAdministrator() needs @InWorkspace() on the controller or handler');
  if (role !== 'administrator' || !session.account || session.userId === null) throw new Error('@ActingAdministrator() needs @Roles(\'administrator\')');
  return { workspaceId, userId: session.userId, name: session.account.displayName };
});

/** The workspace the guard resolved. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const workspaceId = ctx.switchToHttp().getRequest<WithWorkspace>().workspaceId;
  if (!workspaceId) throw new Error('@Workspace() needs @InWorkspace() on the controller or handler');
  return workspaceId;
});
