import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Database, Transaction } from './database.ts';
import { sql } from './sql.ts';
import { WorkspaceId } from './workspace.ts';

// Server-side sessions (ADR 0022): the browser holds a random 256-bit token, the database only its
// hash. shearpath_app reaches a session only by presenting its token (auth.session's policy).

/** A session token as the cookie carries it: 32 random bytes, base64url. Anything else is no session. */
export const SessionToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/).brand<'SessionToken'>();
export type SessionToken = z.infer<typeof SessionToken>;

export interface Session {
  id: string;
  workspaceId: WorkspaceId;
  /** None for a demo visitor. */
  userId: string | null;
  sharedDevice: boolean;
}

export interface SessionLimits {
  /** How long a session lasts from its creation, whatever its use. */
  maxAgeMs: number;
  /** How stale last_used_at may get before a request writes it again. */
  touchAfterMs?: number;
}

const DEFAULT_TOUCH_AFTER_MS = 60_000;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Presents the token for this transaction: auth.session's policy then shows its session alone. */
async function present(tx: Transaction, token: string): Promise<void> {
  await tx.query(sql`select set_config('app.session_token_hash', ${hashOf(token)}, true)`);
}

/** Opens a session in a workspace and returns its token, which only the cookie keeps. */
export async function openSession(
  db: Database,
  session: { workspaceId: WorkspaceId; sharedDevice: boolean; userId?: string },
): Promise<SessionToken> {
  const token = SessionToken.parse(randomBytes(32).toString('base64url'));
  await db.transaction('read committed', async (tx) => {
    await present(tx, token);
    await tx.query(sql`
      insert into auth.session (token_hash, user_id, workspace_id, shared_device)
      values (decode(${hashOf(token)}, 'hex'), ${session.userId ?? null}, ${session.workspaceId}, ${session.sharedDevice})
    `);
  });
  return token;
}

const Row = z.object({
  id: z.uuid(),
  workspace_id: WorkspaceId,
  user_id: z.uuid().nullable(),
  shared_device: z.boolean(),
  stale: z.boolean(),
});

/**
 * The live session a token names: undefined if the token is malformed or unknown, or its session
 * is revoked or older than `maxAgeMs`. Marks it used, at most once per `touchAfterMs`.
 */
export async function resolveSession(db: Database, token: unknown, limits: SessionLimits): Promise<Session | undefined> {
  const parsed = SessionToken.safeParse(token);
  if (!parsed.success) return undefined;
  const touchAfterMs = limits.touchAfterMs ?? DEFAULT_TOUCH_AFTER_MS;
  return db.transaction('read committed', async (tx) => {
    await present(tx, parsed.data);
    const rows = await tx.query(sql`
      select id, workspace_id, user_id, shared_device,
             last_used_at < now() - make_interval(secs => ${touchAfterMs / 1000}) as stale
      from auth.session
      where revoked_at is null and created_at > now() - make_interval(secs => ${limits.maxAgeMs / 1000})
    `);
    if (rows.length === 0) return undefined;
    const row = Row.parse(rows[0]);
    if (row.stale) await tx.query(sql`update auth.session set last_used_at = now() where id = ${row.id}`);
    return { id: row.id, workspaceId: row.workspace_id, userId: row.user_id, sharedDevice: row.shared_device };
  });
}

/** Moves a live session to another workspace: a demo visitor rejoining after a reset. */
export async function moveSession(db: Database, token: SessionToken, workspaceId: WorkspaceId): Promise<void> {
  await db.transaction('read committed', async (tx) => {
    await present(tx, token);
    await tx.query(sql`update auth.session set workspace_id = ${workspaceId} where revoked_at is null`);
  });
}
