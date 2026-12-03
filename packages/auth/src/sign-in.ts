import { type Database, refuse, sql, WorkspaceId } from '@shearpath/platform';
import { z } from 'zod';
import { Username } from './accounts.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { openSession, revokeSession, type SessionToken } from './sessions.ts';

// Password sign-in (ADR 0022), as shearpath_auth. Throttling comes in #181, the workspace picker
// and the temporary-password change in #182.

/**
 * A hash nobody's password matches, verified when the username is unknown, so an unknown username
 * costs the same argon2id work as a wrong password and the answer's timing doesn't tell them apart.
 */
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= hashPassword(`decoy ${crypto.randomUUID()}`));

const Account = z.object({ id: z.uuid(), password_hash: z.string(), disabled: z.boolean() });

export interface SignedIn {
  token: SessionToken;
  workspaceId: WorkspaceId;
  accountId: string;
}

/**
 * Checks a username and password, and opens a new session in the account's workspace, revoking
 * the session the browser held before (`replacing`), if any. A wrong username or password is one
 * refusal, 401 sign-in-failed, which doesn't say whether the account exists. Only someone with the
 * right password learns that the account is disabled (403), or has no workspace or several (#182).
 */
export async function signIn(
  auth: Database,
  input: { username: unknown; password: unknown; sharedDevice: boolean; replacing?: unknown },
): Promise<SignedIn> {
  const password = typeof input.password === 'string' ? input.password : '';
  const username = Username.safeParse(input.username);
  const rows = username.success
    ? await auth.query(sql`select id, password_hash, disabled_at is not null as disabled from auth.account where username = ${username.data}`)
    : [];
  const account = rows.length > 0 ? Account.parse(rows[0]) : undefined;
  const matches = await verifyPassword(account?.password_hash ?? (await decoyHash()), password);
  if (!account || !matches) return refuse(401, 'sign-in-failed', 'the username or password is wrong');
  if (account.disabled) refuse(403, 'account-disabled', 'this account is disabled; an administrator can enable it');

  const memberships = await auth.query<{ workspace_id: string }>(sql`
    select workspace_id from auth.membership where account_id = ${account.id} order by created_at
  `);
  if (memberships.length === 0) refuse(403, 'no-workspace', 'this account belongs to no workspace yet; ask an administrator');
  if (memberships.length > 1) refuse(409, 'workspace-choice-required', 'this account belongs to several workspaces; choosing one comes with the workspace picker');
  const workspaceId = WorkspaceId.parse(memberships[0]!.workspace_id);

  // A new session at sign-in, never the old one reused (ADR 0022).
  if (input.replacing !== undefined) await revokeSession(auth, input.replacing);
  const token = await openSession(auth, { workspaceId, sharedDevice: input.sharedDevice, userId: account.id });
  return { token, workspaceId, accountId: account.id };
}
