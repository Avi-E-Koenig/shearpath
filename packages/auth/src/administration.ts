import { event, type Member, Role } from '@shearpath/contracts';
import { type Database, inUnitOfWork, type Queryable, recordEvent, refuse, sql, Timestamp, type WorkspaceId, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import { DisplayName, MembershipRoles, Username } from './accounts.ts';
import { hashPassword, temporaryPassword } from './passwords.ts';

// The administrator's powers (#184, ADR 0022): their own workspace's members, and nothing beyond it.
// Every query names the administrator's workspace; shearpath_auth's policies don't. Each change is
// one transaction with its outbox event, in that workspace, the administrator as actor. Never a
// password or its hash in an event.

/** The administrator acting: the workspace their session is in, and who they are. */
export interface Administrator {
  readonly workspaceId: WorkspaceId;
  readonly userId: string;
  readonly name: string;
}

/** A change that ended sessions: their ids, so the caller drops their sockets. */
export interface Revoking {
  readonly revoked: string[];
}

const by = (admin: Administrator) => ({ role: 'administrator' as const, name: admin.name, userId: admin.userId });

const MemberRow = z.object({
  accountId: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  roles: z.array(Role),
  mustChangePassword: z.boolean(),
  disabled: z.boolean(),
  addedAt: Timestamp,
});

const selectMembers = (db: Queryable, workspaceId: WorkspaceId, accountId: string | null) =>
  db
    .query(
      sql`
    select a.id as "accountId", a.username, a.display_name as "displayName", m.roles,
           a.must_change_password as "mustChangePassword", a.disabled_at is not null as disabled, m.created_at as "addedAt"
    from auth.membership m join auth.account a on a.id = m.account_id
    where m.workspace_id = ${workspaceId} and (${accountId}::uuid is null or a.id = ${accountId}::uuid)
    order by a.username
  `,
    )
    .then((rows) => z.array(MemberRow).parse(rows));

/** The workspace's members, by username. */
export const listMembers = (auth: Database, admin: Administrator): Promise<Member[]> => selectMembers(auth, admin.workspaceId, null);

/**
 * The member, or 404 member-not-found: an account that isn't a member of the administrator's
 * workspace is no one to them, whether it exists elsewhere or not.
 */
async function memberOrRefuse(db: Queryable, admin: Administrator, accountId: string): Promise<Member> {
  const [member] = z.uuid().safeParse(accountId).success ? await selectMembers(db, admin.workspaceId, accountId) : [];
  if (!member) return refuse(404, 'member-not-found', 'no such member in this workspace');
  return member;
}

/**
 * Refuses a change that leaves the workspace with no administrator able to sign in, so its members
 * can always be managed. Under SERIALIZABLE, two administrators demoting each other at once can't
 * both pass.
 */
async function keepAnAdministrator(tx: Queryable, workspaceId: WorkspaceId): Promise<void> {
  const rows = await tx.query<{ count: number }>(sql`
    select count(*)::int as count from auth.membership m join auth.account a on a.id = m.account_id
    where m.workspace_id = ${workspaceId} and 'administrator' = any(m.roles) and a.disabled_at is null
  `);
  if (rows[0]!.count === 0) refuse(409, 'last-administrator', 'the workspace must keep an administrator; make someone else one first');
}

/** Ends the member's sessions in this workspace only. */
async function revokeInWorkspace(tx: Queryable, accountId: string, workspaceId: WorkspaceId): Promise<string[]> {
  const rows = await tx.query<{ id: string }>(sql`
    update auth.session set revoked_at = now()
    where user_id = ${accountId} and workspace_id = ${workspaceId} and revoked_at is null
    returning id
  `);
  return rows.map((row) => row.id);
}

const rolesOrRefuse = (roles: readonly string[]) => {
  const parsed = MembershipRoles.safeParse(roles);
  if (!parsed.success) return refuse(422, 'invalid-membership', 'a membership holds one or more of planner, warehouse, operator, supervisor and administrator');
  return parsed.data;
};

const inWorkspace = <T>(auth: Database, admin: Administrator, work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(auth, admin.workspaceId, work);

const code = (error: unknown) => (error as { code?: string }).code;

/**
 * Creates an account with a temporary password the server chooses, as a member with these roles.
 * The password is returned this once; only its hash is kept. Refuses a taken username.
 */
export async function createMember(
  auth: Database,
  admin: Administrator,
  input: { username: string; displayName: string; roles: readonly string[] },
): Promise<{ member: Member; temporaryPassword: string }> {
  const username = Username.safeParse(input.username);
  if (!username.success) return refuse(422, 'invalid-account', username.error.issues[0]!.message);
  const displayName = DisplayName.safeParse(input.displayName);
  if (!displayName.success) return refuse(422, 'invalid-account', 'a display name is 1 to 200 characters');
  const roles = rolesOrRefuse(input.roles);
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  const member = await inWorkspace(auth, admin, async (tx) => {
    const taken = await tx.query(sql`select 1 from auth.account where username = ${username.data}`);
    if (taken.length > 0) refuse(409, 'username-taken', `the username ${username.data} is taken`);
    const [row] = await tx.query<{ id: string }>(sql`
      insert into auth.account (username, display_name, password_hash, must_change_password)
      values (${username.data}, ${displayName.data}, ${hash}, true)
      returning id
    `);
    await tx.query(sql`insert into auth.membership (account_id, workspace_id, roles) values (${row!.id}, ${admin.workspaceId}, ${roles})`);
    await recordEvent(
      tx,
      event('MemberAdded', 1, { accountId: row!.id, username: username.data, displayName: displayName.data, roles, newAccount: true, by: by(admin) }),
    );
    return memberOrRefuse(tx, admin, row!.id);
  });
  return { member, temporaryPassword: password };
}

/**
 * Adds an existing account, by username, as a member with these roles: its password and its other
 * workspaces are untouched. 404 account-not-found if there is none; 409 already-a-member.
 */
export async function addExistingMember(auth: Database, admin: Administrator, input: { username: string; roles: readonly string[] }): Promise<Member> {
  const username = Username.safeParse(input.username);
  const roles = rolesOrRefuse(input.roles);
  return inWorkspace(auth, admin, async (tx) => {
    const rows = username.success
      ? await tx.query<{ id: string; display_name: string }>(sql`select id, display_name from auth.account where username = ${username.data}`)
      : [];
    if (!rows[0]) return refuse(404, 'account-not-found', 'no account has that username');
    const { id, display_name: displayName } = rows[0];
    try {
      await tx.query(sql`insert into auth.membership (account_id, workspace_id, roles) values (${id}, ${admin.workspaceId}, ${roles})`);
    } catch (error) {
      if (code(error) === '23505') refuse(409, 'already-a-member', 'the account is already a member of this workspace');
      throw error;
    }
    await recordEvent(tx, event('MemberAdded', 1, { accountId: id, username: username.data!, displayName, roles, newAccount: false, by: by(admin) }));
    return memberOrRefuse(tx, admin, id);
  });
}

/**
 * Sets a member's roles in the workspace and ends their sessions there at once; their sessions in
 * other workspaces go on. Refused if it leaves the workspace with no administrator.
 */
export async function changeRoles(
  auth: Database,
  admin: Administrator,
  accountId: string,
  input: { roles: readonly string[] },
): Promise<{ member: Member } & Revoking> {
  const roles = rolesOrRefuse(input.roles);
  return inWorkspace(auth, admin, async (tx) => {
    const before = await memberOrRefuse(tx, admin, accountId);
    await tx.query(sql`update auth.membership set roles = ${roles} where account_id = ${accountId} and workspace_id = ${admin.workspaceId}`);
    await keepAnAdministrator(tx, admin.workspaceId);
    const revoked = await revokeInWorkspace(tx, accountId, admin.workspaceId);
    await recordEvent(tx, event('MemberRolesChanged', 1, { accountId, roles, previousRoles: before.roles, by: by(admin) }));
    return { member: await memberOrRefuse(tx, admin, accountId), revoked };
  });
}

/**
 * Removes a member from the workspace and ends their sessions there at once. The account remains,
 * with its other workspaces. Refused if it leaves the workspace with no administrator.
 */
export async function removeMember(auth: Database, admin: Administrator, accountId: string): Promise<Revoking> {
  return inWorkspace(auth, admin, async (tx) => {
    await memberOrRefuse(tx, admin, accountId);
    await tx.query(sql`delete from auth.membership where account_id = ${accountId} and workspace_id = ${admin.workspaceId}`);
    await keepAnAdministrator(tx, admin.workspaceId);
    const revoked = await revokeInWorkspace(tx, accountId, admin.workspaceId);
    await recordEvent(tx, event('MemberRemoved', 1, { accountId, by: by(admin) }));
    return { revoked };
  });
}

/**
 * Resets a member's password to a temporary one, returned this once, and ends every session of the
 * account: a password belongs to the account, not to one workspace. So it is refused (403
 * account-in-other-workspaces) unless the administrator is also an administrator of every other
 * workspace the account belongs to: otherwise one workspace's administrator could take over an
 * account that works in another. An administrator changes their own password, not resets it.
 */
export async function resetPassword(auth: Database, admin: Administrator, accountId: string): Promise<{ temporaryPassword: string } & Revoking> {
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  return inWorkspace(auth, admin, async (tx) => {
    await memberOrRefuse(tx, admin, accountId);
    if (accountId === admin.userId) refuse(409, 'own-password-reset', 'change your own password instead');
    const beyond = await tx.query(sql`
      select 1 from auth.membership t
      where t.account_id = ${accountId} and t.workspace_id <> ${admin.workspaceId}
        and not exists (select 1 from auth.membership a
                        where a.account_id = ${admin.userId} and a.workspace_id = t.workspace_id and 'administrator' = any(a.roles))
    `);
    if (beyond.length > 0) {
      refuse(403, 'account-in-other-workspaces', 'the account also belongs to a workspace you do not administer; only an administrator of all its workspaces can reset its password');
    }
    await tx.query(sql`update auth.account set password_hash = ${hash}, must_change_password = true where id = ${accountId}`);
    const revoked = (await tx.query<{ id: string }>(sql`
      update auth.session set revoked_at = now() where user_id = ${accountId} and revoked_at is null returning id
    `)).map((row) => row.id);
    await recordEvent(tx, event('MemberPasswordReset', 1, { accountId, by: by(admin) }));
    return { temporaryPassword: password, revoked };
  });
}
