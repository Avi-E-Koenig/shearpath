import { Role } from '@shearpath/contracts';
import { type Database, refuse, sql, WorkspaceId } from '@shearpath/platform';
import { z } from 'zod';
import { checkPassword, hashPassword } from './passwords.ts';
import { idOf } from './rows.ts';

// Accounts and memberships (ADR 0022), as shearpath_auth: the environment's people and their roles
// in each workspace. Nothing here touches a business table.

/**
 * A username as stored: lowercase, so usernames compare case-insensitively. 3 to 64 of a–z, 0–9,
 * dot, underscore and hyphen, starting and ending with a letter or digit.
 */
export const Username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/, 'a username is 3 to 64 of a–z, 0–9, ".", "_" and "-", starting and ending with a letter or digit');

// 100, the longest name an actor column records beside a claim or a decision (coordination.task,
// production.surplus_disposition): a longer one could sign in but not act.
export const DisplayName = z.string().trim().min(1).max(100);

/** One or more of the five roles, each once, in the order Role lists them. */
export const MembershipRoles = z
  .array(Role)
  .min(1)
  .transform((roles) => Role.options.filter((role) => roles.includes(role)));

export interface NewAccount {
  username: string;
  displayName: string;
  password: string;
  /** A temporary password, which the person must change at their next sign-in (#182). */
  mustChangePassword: boolean;
}

const code = (error: unknown) => (error as { code?: string }).code;

/** Whether a username is taken, in any case. A malformed one is never taken. */
export async function usernameTaken(db: Database, username: string): Promise<boolean> {
  const parsed = Username.safeParse(username);
  if (!parsed.success) return false;
  return (await db.query(sql`select 1 from auth.account where username = ${parsed.data}`)).length > 0;
}

/**
 * Creates an account. Refuses a malformed username or display name (422 invalid-account), a
 * password that breaks the rule, and a username already taken (409 username-taken): an existing
 * account is never overwritten.
 */
export async function createAccount(db: Database, account: NewAccount): Promise<{ accountId: string; username: string }> {
  const username = Username.safeParse(account.username);
  if (!username.success) return refuse(422, 'invalid-account', username.error.issues[0]!.message);
  const displayName = DisplayName.safeParse(account.displayName);
  if (!displayName.success) return refuse(422, 'invalid-account', 'a display name is 1 to 100 characters');
  checkPassword(account.password, username.data);
  const passwordHash = await hashPassword(account.password);
  try {
    const rows = await db.query(sql`
      insert into auth.account (username, display_name, password_hash, must_change_password)
      values (${username.data}, ${displayName.data}, ${passwordHash}, ${account.mustChangePassword})
      returning id
    `);
    return { accountId: idOf(rows)!, username: username.data };
  } catch (error) {
    if (code(error) === '23505') refuse(409, 'username-taken', `the username ${username.data} is taken`);
    throw error;
  }
}

/** Gives an account roles in a workspace. Refuses a second membership in the same workspace. */
export async function addMembership(db: Database, membership: { accountId: string; workspaceId: WorkspaceId; roles: Role[] }): Promise<void> {
  const roles = MembershipRoles.safeParse(membership.roles);
  if (!roles.success) {
    return refuse(422, 'invalid-membership', 'a membership holds one or more of planner, warehouse, operator, supervisor and administrator');
  }
  try {
    await db.query(sql`
      insert into auth.membership (account_id, workspace_id, roles)
      values (${membership.accountId}, ${membership.workspaceId}, ${roles.data})
    `);
  } catch (error) {
    if (code(error) === '23505') refuse(409, 'already-a-member', 'the account is already a member of this workspace');
    if (code(error) === '23503') refuse(404, 'not-found', 'no such account or workspace');
    throw error;
  }
}

export interface Membership {
  workspaceId: WorkspaceId;
  roles: Role[];
}

const MembershipRow = z.object({ workspace_id: WorkspaceId, roles: z.array(Role) });

/** An account's memberships, oldest first: the workspaces it may enter and its roles in each. */
export async function membershipsOf(db: Database, accountId: string): Promise<Membership[]> {
  const rows = await db.query(sql`
    select workspace_id, roles from auth.membership where account_id = ${accountId} order by created_at, workspace_id
  `);
  return rows.map((row) => {
    const parsed = MembershipRow.parse(row);
    return { workspaceId: parsed.workspace_id, roles: parsed.roles };
  });
}

/** The roles an account holds in one workspace: none if it isn't a member there, or is disabled. */
export async function rolesIn(db: Database, accountId: string, workspaceId: WorkspaceId): Promise<Role[]> {
  const rows = await db.query(sql`
    select m.roles from auth.membership m join auth.account a on a.id = m.account_id
    where m.account_id = ${accountId} and m.workspace_id = ${workspaceId} and a.disabled_at is null
  `);
  return rows.length === 0 ? [] : z.object({ roles: z.array(Role) }).parse(rows[0]).roles;
}
