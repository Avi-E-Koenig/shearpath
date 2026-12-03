import { Role } from '@shearpath/contracts';
import { type Database, type Queryable, sql, WorkspaceId } from '@shearpath/platform';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

// Server-side sessions (ADR 0022), as shearpath_auth: the browser holds a random 256-bit token, the
// database only its SHA-256 hash.

/** A session token as the cookie carries it: 32 random bytes, base64url. Anything else is no session. */
export const SessionToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/).brand<'SessionToken'>();
export type SessionToken = z.infer<typeof SessionToken>;

export interface Session {
  id: string;
  /** None while a signed-in account in several workspaces hasn't picked one: then it may only pick. */
  workspaceId: WorkspaceId | null;
  /** None for a demo visitor. */
  userId: string | null;
  sharedDevice: boolean;
  /** The signed-in account; none for a demo visitor. */
  account: { username: string; displayName: string } | null;
  /** The account's roles in the session's workspace (none if it has no membership there); null for a demo visitor. */
  roles: Role[] | null;
  /** The account's password is temporary: until it is changed, the session may do nothing else. */
  mustChangePassword: boolean;
}

export interface SessionLimits {
  /** How long a session lasts from its creation, whatever its use. */
  maxAgeMs: number;
  /** How long a shared device's session lasts unused. A personal device's has no idle limit. */
  idleMs: number;
  /**
   * How stale last_used_at may get before a request writes it again. A shared device's session may
   * therefore end up to this much before `idleMs` of real idleness.
   */
  touchAfterMs?: number;
}

const DEFAULT_TOUCH_AFTER_MS = 60_000;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Opens a session in a workspace and returns its token, which only the cookie keeps. */
export async function openSession(
  db: Queryable,
  // A session without a workspace is a signed-in account's, picking one.
  session: { workspaceId: WorkspaceId; sharedDevice: boolean; userId?: string } | { workspaceId: null; sharedDevice: boolean; userId: string },
): Promise<SessionToken> {
  const token = SessionToken.parse(randomBytes(32).toString('base64url'));
  await db.query(sql`
    insert into auth.session (token_hash, user_id, workspace_id, shared_device)
    values (decode(${hashOf(token)}, 'hex'), ${session.userId ?? null}, ${session.workspaceId}, ${session.sharedDevice})
  `);
  return token;
}

const Row = z.object({
  id: z.uuid(),
  workspace_id: WorkspaceId.nullable(),
  user_id: z.uuid().nullable(),
  shared_device: z.boolean(),
  stale: z.boolean(),
  username: z.string().nullable(),
  display_name: z.string().nullable(),
  roles: z.array(Role),
  must_change_password: z.boolean().nullable(),
});

const seconds = (ms: number) => ms / 1000;

/**
 * The live session a token names: undefined if the token is malformed or unknown, or its session
 * is revoked, older than `maxAgeMs`, idle past `idleMs` on a shared device, or its account is
 * disabled. A request marks it used, at most once per `touchAfterMs`; `touch: false` (a socket's
 * check, which isn't use) leaves it.
 */
export async function resolveSession(
  db: Database,
  token: unknown,
  limits: SessionLimits,
  { touch = true }: { touch?: boolean } = {},
): Promise<Session | undefined> {
  const parsed = SessionToken.safeParse(token);
  if (!parsed.success) return undefined;
  const touchAfterMs = limits.touchAfterMs ?? DEFAULT_TOUCH_AFTER_MS;
  const rows = await db.query(sql`
    select s.id, s.workspace_id, s.user_id, s.shared_device,
           s.last_used_at < now() - make_interval(secs => ${seconds(touchAfterMs)}) as stale,
           a.username, a.display_name, coalesce(m.roles, '{}') as roles, a.must_change_password
    from auth.session s
    left join auth.account a on a.id = s.user_id
    left join auth.membership m on m.account_id = s.user_id and m.workspace_id = s.workspace_id
    -- Live: not revoked, within its total age, within its idle limit if shared, its account enabled.
    where s.token_hash = decode(${hashOf(parsed.data)}, 'hex')
      and s.revoked_at is null
      and s.created_at > now() - make_interval(secs => ${seconds(limits.maxAgeMs)})
      and (not s.shared_device or s.last_used_at > now() - make_interval(secs => ${seconds(limits.idleMs)}))
      and (s.user_id is null or a.disabled_at is null)
  `);
  if (rows.length === 0) return undefined;
  const row = Row.parse(rows[0]);
  if (touch && row.stale) await db.query(sql`update auth.session set last_used_at = now() where id = ${row.id}`);
  const signedIn = row.user_id !== null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    sharedDevice: row.shared_device,
    account: signedIn ? { username: row.username!, displayName: row.display_name! } : null,
    roles: signedIn ? row.roles : null,
    mustChangePassword: row.must_change_password === true,
  };
}

/**
 * Which of these sessions may still hold sockets, without marking any used: open sockets' periodic
 * check. Live, and not waiting for a temporary password's change, which allows nothing else.
 */
export async function liveSessionIds(db: Database, ids: readonly string[], limits: SessionLimits): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.query<{ id: string }>(sql`
    select s.id from auth.session s left join auth.account a on a.id = s.user_id
    where s.id = any(${[...ids]}::uuid[])
      and s.revoked_at is null
      and s.created_at > now() - make_interval(secs => ${seconds(limits.maxAgeMs)})
      and (not s.shared_device or s.last_used_at > now() - make_interval(secs => ${seconds(limits.idleMs)}))
      and (s.user_id is null or a.disabled_at is null)
      and not coalesce(a.must_change_password, false)
  `);
  return new Set(rows.map((row) => row.id));
}

/** Revokes every live session of an account, at once (a password change): their ids, for their sockets. */
export async function revokeAccountSessions(db: Queryable, accountId: string): Promise<string[]> {
  const rows = await db.query<{ id: string }>(sql`
    update auth.session set revoked_at = now() where user_id = ${accountId} and revoked_at is null returning id
  `);
  return rows.map((row) => row.id);
}

/** Revokes the session a token names, at once. Returns its id, or undefined if there was none live. */
export async function revokeSession(db: Queryable, token: unknown): Promise<string | undefined> {
  const parsed = SessionToken.safeParse(token);
  if (!parsed.success) return undefined;
  const rows = await db.query<{ id: string }>(sql`
    update auth.session set revoked_at = now()
    where token_hash = decode(${hashOf(parsed.data)}, 'hex') and revoked_at is null
    returning id
  `);
  return rows[0]?.id;
}

/**
 * Moves a live demo session (one without a user) to another workspace: a visitor rejoining after a
 * demo reset. A signed-in session never changes workspace this way. Returns whether it moved.
 */
export async function moveDemoSession(db: Database, token: SessionToken, workspaceId: WorkspaceId): Promise<boolean> {
  const rows = await db.query(sql`
    update auth.session set workspace_id = ${workspaceId}
    where token_hash = decode(${hashOf(token)}, 'hex') and user_id is null and revoked_at is null
    returning id
  `);
  return rows.length > 0;
}
