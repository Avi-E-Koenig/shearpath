import { type Database, refuse, sql, type WorkspaceId } from '@shearpath/platform';
import { z } from 'zod';
import { rolesIn } from './accounts.ts';
import { checkPassword, hashPassword, verifyPassword } from './passwords.ts';
import { openSession, revokeAccountSessions, revokeSession, type Session, type SessionToken } from './sessions.ts';
import { beginAttempt, type Throttle } from './throttle.ts';

// What a signed-in person does for themselves (#182): change their password, temporary or not,
// and pick or switch workspace. Each ends the session it came from and opens a new one.

export interface Replaced {
  token: SessionToken;
  /** Every session that ended, the old one included: their sockets go too. */
  revoked: string[];
}

/** A signed-in session, or 401: a demo session has no account to act for. */
function signedIn(session: Session | undefined): Session & { userId: string } {
  if (!session || session.userId === null) return refuse(401, 'session-required', 'sign in first');
  return session as Session & { userId: string };
}

/**
 * Changes the account's password: the current one (temporary or not) must match, and the new one
 * must follow the password rule and differ from it. It clears the temporary flag, and ends every
 * session of the account, this one included: the browser gets a fresh session in the same
 * workspace, and anyone else holding a session must sign in with the new password (ADR 0022).
 * A wrong current password counts as a failed sign-in for the account and the address (#181), so
 * a session someone left open can't be used to guess the password: once throttled, the change is
 * refused like a sign-in (429 sign-in-throttled) before the password is checked.
 */
export async function changePassword(
  auth: Database,
  session: Session | undefined,
  input: { currentPassword: string; newPassword: string },
  throttle: Throttle,
): Promise<Replaced> {
  const { userId, workspaceId, sharedDevice } = signedIn(session);
  const rows = await auth.query(sql`select username, password_hash from auth.account where id = ${userId}`);
  const account = z.object({ username: z.string(), password_hash: z.string() }).parse(rows[0]);
  const attempt = await beginAttempt(auth, account.username, throttle);
  if (!(await verifyPassword(account.password_hash, input.currentPassword))) refuse(403, 'wrong-password', 'the current password is wrong');
  await attempt.succeeded();
  checkPassword(input.newPassword, account.username);
  if (input.newPassword === input.currentPassword) refuse(422, 'password-unchanged', 'the new password must differ from the current one');

  const hash = await hashPassword(input.newPassword);
  return auth.transaction('read committed', async (tx) => {
    await tx.query(sql`update auth.account set password_hash = ${hash}, must_change_password = false where id = ${userId}`);
    const revoked = await revokeAccountSessions(tx, userId);
    const token = await openSession(tx, workspaceId === null ? { workspaceId: null, sharedDevice, userId } : { workspaceId, sharedDevice, userId });
    return { token, revoked };
  });
}

/**
 * Picks the workspace a session enters, or switches to another, without the password: the current
 * session must be live, signed in, with no password change pending, and the account a member of
 * the workspace. The session ends and a new one opens there (ADR 0022: changing workspace starts a
 * new session). Whether the workspace still serves requests is the caller's to check.
 */
export async function switchWorkspace(
  auth: Database,
  session: Session | undefined,
  token: unknown,
  workspaceId: WorkspaceId,
): Promise<Replaced> {
  const { userId, sharedDevice, mustChangePassword } = signedIn(session);
  if (mustChangePassword) refuse(403, 'password-change-required', 'change the temporary password first');
  if ((await rolesIn(auth, userId, workspaceId)).length === 0) refuse(403, 'not-a-member', 'this account is not a member of that workspace');
  return auth.transaction('read committed', async (tx) => {
    const revoked = await revokeSession(tx, token);
    if (!revoked) refuse(401, 'session-required', 'this session has ended; sign in again');
    return { token: await openSession(tx, { workspaceId, sharedDevice, userId }), revoked: [revoked!] };
  });
}
