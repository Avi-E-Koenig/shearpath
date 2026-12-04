import { type Database, refuse, sql, WorkspaceId } from '@shearpath/platform';
import { z } from 'zod';
import { Username } from './accounts.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { openSession, revokeSession, type SessionToken } from './sessions.ts';
import { beginAttempt, type Throttle } from './throttle.ts';

// Password sign-in (ADR 0022), as shearpath_auth, throttled per username and address (#181).

/**
 * A hash nobody's password matches, verified when the username is unknown, so an unknown username
 * costs the same argon2id work as a wrong password and the answer's timing doesn't tell them apart.
 */
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= hashPassword(`decoy ${crypto.randomUUID()}`));

const Account = z.object({ id: z.uuid(), password_hash: z.string(), disabled: z.boolean() });

export interface SignedIn {
  token: SessionToken;
  /** None for an account in several workspaces: its session picks one next (#182). */
  workspaceId: WorkspaceId | null;
  accountId: string;
  /** The session it replaced, if the browser held a live one: its sockets go too. */
  revoked: string | undefined;
}

/** Which of these workspaces still serve requests, in the order given. Sign-in can't read workspaces itself. */
export type ActiveWorkspaces = (ids: WorkspaceId[]) => Promise<WorkspaceId[]>;

const Membership = z.object({ workspace_id: WorkspaceId });

/**
 * Checks a username and password, and opens a new session, revoking the session the browser held
 * before (`replacing`), if any: in the account's workspace, or, for an account in several, in none
 * yet, so that it picks one next. A wrong username or password is one refusal, 401 sign-in-failed,
 * which doesn't say whether the account exists. Only someone with the right password learns that
 * the account is disabled or has no workspace that still serves requests (403): memberships in
 * retired workspaces don't count, so one active and one retired goes straight in. Too many failures for the username or the
 * address refuse the attempt before its password is checked (429 sign-in-throttled), alike for
 * an unknown username.
 */
export async function signIn(
  auth: Database,
  input: { username: unknown; password: unknown; sharedDevice: boolean; replacing?: unknown },
  throttle: Throttle,
  active: ActiveWorkspaces,
): Promise<SignedIn> {
  const attempt = await beginAttempt(auth, input.username, throttle);
  const password = typeof input.password === 'string' ? input.password : '';
  const username = Username.safeParse(input.username);
  const rows = username.success
    ? await auth.query(sql`select id, password_hash, disabled_at is not null as disabled from auth.account where username = ${username.data}`)
    : [];
  const account = rows.length > 0 ? Account.parse(rows[0]) : undefined;
  const matches = await verifyPassword(account?.password_hash ?? (await decoyHash()), password);
  if (!account || !matches) return refuse(401, 'sign-in-failed', 'the username or password is wrong');
  // Deliberate (#198): the right password clears the username's failures even when the account is
  // disabled. Harmless: a disabled account can't sign in whatever its count, and only someone with
  // its password gets here.
  await attempt.succeeded();
  if (account.disabled) refuse(403, 'account-disabled', 'this account is disabled; ask whoever runs this environment to enable it');

  const memberships = await auth.query(sql`
    select workspace_id from auth.membership where account_id = ${account.id} order by created_at
  `);
  const workspaces = await active(memberships.map((row) => Membership.parse(row).workspace_id));
  if (workspaces.length === 0) refuse(403, 'no-workspace', 'this account belongs to no open workspace; ask an administrator');
  const workspaceId = workspaces.length === 1 ? workspaces[0]! : null;

  // A new session at sign-in, never the old one reused (ADR 0022).
  const revoked = input.replacing === undefined ? undefined : await revokeSession(auth, input.replacing);
  const token = await openSession(auth, workspaceId === null
    ? { workspaceId: null, sharedDevice: input.sharedDevice, userId: account.id }
    : { workspaceId, sharedDevice: input.sharedDevice, userId: account.id });
  return { token, workspaceId, accountId: account.id, revoked };
}
