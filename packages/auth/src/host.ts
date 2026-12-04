import { event } from '@shearpath/contracts';
import { adapterDisconnect, type Database, inSerializableRetrying, type NewEvent, recordEvent, refuse, scopeToWorkspace, sessionRoom, sql, type Transaction, WorkspaceId } from '@shearpath/platform';
import { z } from 'zod';
import { Username } from './accounts.ts';
import { idsOf } from './rows.ts';

// Host commands on accounts (#184, ADR 0022): run by whoever operates the environment, not by any
// workspace's administrator, so they reach every workspace the account belongs to. Each records
// its event in every one of them, in the same transaction, retried when it conflicts with a
// concurrent one (40001), as a unit of work is.

export interface HostResult {
  readonly accountId: string;
  /** The sessions that ended; their open sockets are disconnected on every api replica when the change commits. */
  readonly revoked: string[];
  /** The workspaces the account was a member of. */
  readonly workspaces: WorkspaceId[];
  /** Workspaces this left with no administrator able to sign in, which had one before (disabling only: deleting refuses that). */
  readonly withoutAdministrator: WorkspaceId[];
}

async function accountOrRefuse(tx: Transaction, username: string): Promise<{ id: string; disabled: boolean }> {
  const parsed = Username.safeParse(username);
  const rows = parsed.success ? await tx.query(sql`select id, disabled_at is not null as disabled from auth.account where username = ${parsed.data} for update`) : [];
  if (!rows[0]) return refuse(404, 'account-not-found', 'no account has that username');
  return z.object({ id: z.uuid(), disabled: z.boolean() }).parse(rows[0]);
}

/**
 * Ends the revoked sessions and drops their sockets on every api replica at once, through the
 * per-session rooms (#197): the NOTIFYs go out when the transaction commits, and not at all if it
 * rolls back. A replica not listening then has already disconnected all its sockets, and its
 * live-session check stays the backstop.
 */
async function revokeSessions(tx: Transaction, accountId: string): Promise<string[]> {
  const revoked = idsOf(await tx.query(sql`
    update auth.session set revoked_at = now() where user_id = ${accountId} and revoked_at is null returning id
  `));
  for (const id of revoked) {
    const { channel, payload } = adapterDisconnect(sessionRoom(id));
    await tx.query(sql`select pg_notify(${channel}, ${payload})`);
  }
  return revoked;
}

const workspacesOf = async (tx: Transaction, accountId: string) =>
  z
    .array(z.object({ workspace_id: WorkspaceId }))
    .parse(await tx.query(sql`select workspace_id from auth.membership where account_id = ${accountId} order by workspace_id`))
    .map((row) => row.workspace_id);

/** Of these workspaces, the ones with no enabled administrator. */
async function withoutAdministrator(tx: Transaction, workspaces: WorkspaceId[]): Promise<WorkspaceId[]> {
  if (workspaces.length === 0) return [];
  const rows = await tx.query(sql`
    select w as workspace_id from unnest(${workspaces}::uuid[]) w
    where not exists (select 1 from auth.membership m join auth.account a on a.id = m.account_id
                      where m.workspace_id = w and 'administrator' = any(m.roles) and a.disabled_at is null)
    order by w
  `);
  return z.array(z.object({ workspace_id: WorkspaceId })).parse(rows).map((row) => row.workspace_id);
}

async function recordInEach(tx: Transaction, workspaces: WorkspaceId[], recorded: NewEvent): Promise<void> {
  for (const workspaceId of workspaces) await recordEvent(await scopeToWorkspace(tx, workspaceId), recorded);
}

/**
 * Disables an account everywhere: it can't sign in, and every session ends. Its memberships stay,
 * so its history and roles are kept. Never refused for leaving a workspace without an
 * administrator (a compromised administrator must be stoppable); the result names those workspaces.
 * Disabling a disabled account changes nothing.
 */
export async function disableAccount(auth: Database, username: string): Promise<HostResult> {
  return inSerializableRetrying(auth, async (tx) => {
    const account = await accountOrRefuse(tx, username);
    const workspaces = await workspacesOf(tx, account.id);
    if (account.disabled) return { accountId: account.id, revoked: [], workspaces, withoutAdministrator: [] };
    const before = await withoutAdministrator(tx, workspaces);
    await tx.query(sql`update auth.account set disabled_at = now() where id = ${account.id}`);
    const revoked = await revokeSessions(tx, account.id);
    await recordInEach(tx, workspaces, event('AccountDisabled', 1, { accountId: account.id }));
    const after = await withoutAdministrator(tx, workspaces);
    return { accountId: account.id, revoked, workspaces, withoutAdministrator: after.filter((id) => !before.includes(id)) };
  });
}

/**
 * Deletes an account: its sessions, its memberships, and the account. What it did stays in history
 * under its user id. Refused (409 last-administrator) if a workspace would be left with no
 * administrator able to sign in: disable it instead, or make someone else administrator first.
 */
export async function deleteAccount(auth: Database, username: string): Promise<HostResult> {
  return inSerializableRetrying(auth, async (tx) => {
    const account = await accountOrRefuse(tx, username);
    const workspaces = await workspacesOf(tx, account.id);
    // A workspace already without an enabled administrator (this one disabled, say) has none to lose.
    const before = await withoutAdministrator(tx, workspaces);
    const revoked = await revokeSessions(tx, account.id);
    await tx.query(sql`delete from auth.membership where account_id = ${account.id}`);
    if ((await withoutAdministrator(tx, workspaces)).some((id) => !before.includes(id))) {
      refuse(409, 'last-administrator', 'the account is the last administrator of a workspace; make someone else administrator first');
    }
    await tx.query(sql`delete from auth.session where user_id = ${account.id}`);
    await tx.query(sql`delete from auth.account where id = ${account.id}`);
    await recordInEach(tx, workspaces, event('AccountDeleted', 1, { accountId: account.id }));
    return { accountId: account.id, revoked, workspaces, withoutAdministrator: [] };
  });
}
