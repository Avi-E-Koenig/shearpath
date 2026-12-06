import { databaseConfig, psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, openDatabase, sql } from '@shearpath/platform';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMembership,
  bootstrapWorkspace,
  createAccount,
  membershipsOf,
  moveDemoSession,
  openSession,
  resolveSession,
  changePassword,
  liveSessionIds,
  revokeSession,
  switchWorkspace,
  rolesIn,
  signIn,
  usernameTaken,
  verifyPassword,
  deleteAccount,
  disableAccount,
  type Throttle,
} from '../../src/index.ts';

// The Auth context against PostgreSQL (ADR 0020, ADR 0022): accounts, memberships, sessions and the
// bootstrap, as shearpath_auth, and what that role and shearpath_app can and can't reach.

const scratch = scratchDatabases();
/** Every workspace serves requests: sign-in's own tests retire none. */
const everyActive = async <T>(ids: T[]) => ids;
let db: string;
let auth: Database;
let app: Database;

beforeAll(async () => {
  db = await scratch.migrated();
  auth = await scratch.pool(db, 'shearpath_auth');
  app = await scratch.pool(db, 'shearpath_app');
});
afterAll(() => scratch.cleanUp());

// Limits no other test reaches: throttling has its own tests below.
const throttle: Throttle = {
  address: '192.0.2.1',
  limits: { windowMs: 15 * 60_000, accountFailures: 1000, addressFailures: 1000, baseDelayMs: 60_000, maxDelayMs: 15 * 60_000, retentionMs: 24 * 3_600_000 },
};
const count = async (query: string) => Number((await psql(db, query)).trim());
const refusalOf = async (run: Promise<unknown>) => {
  try {
    await run;
    return undefined;
  } catch (error) {
    if (error instanceof DomainRefusal) return error.refusal.code;
    throw error;
  }
};
let n = 0;
const fresh = (prefix = 'user') => `${prefix}-${++n}`;
const account = (username: string, password = 'correct horse battery staple') =>
  createAccount(auth, { username, displayName: 'Dana Planner', password, mustChangePassword: true });

describe('accounts', () => {
  it('stores the username lowercase with an argon2id hash, and no email', async () => {
    const username = fresh('Dana.Planner');
    const { accountId, username: stored } = await account(` ${username} `);
    expect(stored).toBe(username.toLowerCase());
    const [row] = await auth.query<{ username: string; password_hash: string; must_change_password: boolean; disabled_at: null }>(
      sql`select * from auth.account where id = ${accountId}`,
    );
    expect(row).toMatchObject({ username: stored, must_change_password: true, disabled_at: null });
    expect(Object.keys(row!).sort()).toEqual(['created_at', 'disabled_at', 'display_name', 'id', 'must_change_password', 'password_hash', 'username']);
    expect(await verifyPassword(row!.password_hash, 'correct horse battery staple')).toBe(true);
  });

  it('refuses a username taken in any case, and never overwrites the account', async () => {
    const username = fresh('sam');
    const { accountId } = await account(username);
    expect(await usernameTaken(auth, username.toUpperCase())).toBe(true);
    expect(await refusalOf(account(username.toUpperCase(), 'another long password'))).toBe('username-taken');
    const [row] = await auth.query<{ password_hash: string }>(sql`select password_hash from auth.account where id = ${accountId}`);
    expect(await verifyPassword(row!.password_hash, 'correct horse battery staple')).toBe(true);
  });

  it('refuses a malformed username or display name, and a password that breaks the rule', async () => {
    expect(await refusalOf(account('a'))).toBe('invalid-account');
    expect(await refusalOf(account('dana planner'))).toBe('invalid-account');
    expect(await refusalOf(account('-dana'))).toBe('invalid-account');
    expect(await refusalOf(createAccount(auth, { username: fresh(), displayName: ' ', password: 'correct horse battery', mustChangePassword: false }))).toBe(
      'invalid-account',
    );
    // 100 characters at most, what a claim or a decision records beside its role (#199).
    expect(await refusalOf(createAccount(auth, { username: fresh(), displayName: 'N'.repeat(101), password: 'correct horse battery', mustChangePassword: false }))).toBe(
      'invalid-account',
    );
    await createAccount(auth, { username: fresh(), displayName: 'N'.repeat(100), password: 'correct horse battery', mustChangePassword: false });
    expect(await refusalOf(account(fresh(), 'short'))).toBe('password-too-short');
    const username = fresh('longenough');
    expect(await refusalOf(account(username, username.toUpperCase()))).toBe('password-is-username');
  });

  it('keeps a username lowercase and an argon2id hash in the database itself', async () => {
    await expect(auth.query(sql`insert into auth.account (username, display_name, password_hash, must_change_password) values ('Dana', 'D', '$argon2id$x', false)`)).rejects.toThrow(
      /account_username_check/,
    );
    await expect(auth.query(sql`insert into auth.account (username, display_name, password_hash, must_change_password) values ('dana-x', 'D', 'plain', false)`)).rejects.toThrow(
      /account_password_hash_check/,
    );
  });
});

describe('memberships', () => {
  it('gives an account one or more roles per workspace, and lists them', async () => {
    const one = await scratch.workspace(db);
    const two = await scratch.workspace(db);
    const { accountId } = await account(fresh());
    await addMembership(auth, { accountId, workspaceId: one, roles: ['operator', 'planner', 'operator'] });
    await addMembership(auth, { accountId, workspaceId: two, roles: ['administrator'] });
    expect(await membershipsOf(auth, accountId)).toEqual([
      { workspaceId: one, roles: ['planner', 'operator'] },
      { workspaceId: two, roles: ['administrator'] },
    ]);
    expect(await rolesIn(auth, accountId, one)).toEqual(['planner', 'operator']);
    expect(await rolesIn(auth, accountId, await scratch.workspace(db))).toEqual([]);
  });

  it('refuses no roles, an unknown role and a second membership in one workspace', async () => {
    const workspaceId = await scratch.workspace(db);
    const { accountId } = await account(fresh());
    expect(await refusalOf(addMembership(auth, { accountId, workspaceId, roles: [] }))).toBe('invalid-membership');
    expect(await refusalOf(addMembership(auth, { accountId, workspaceId, roles: ['foreman' as 'planner'] }))).toBe('invalid-membership');
    await addMembership(auth, { accountId, workspaceId, roles: ['planner'] });
    expect(await refusalOf(addMembership(auth, { accountId, workspaceId, roles: ['operator'] }))).toBe('already-a-member');
    expect(await refusalOf(addMembership(auth, { accountId: '00000000-0000-4000-8000-000000000000', workspaceId, roles: ['planner'] }))).toBe('not-found');
    // The database holds the same line: a role once, from the five.
    await expect(auth.query(sql`update auth.membership set roles = ${['planner', 'planner']} where account_id = ${accountId}`)).rejects.toThrow(/membership_roles_check/);
    await expect(auth.query(sql`update auth.membership set roles = ${['owner']} where account_id = ${accountId}`)).rejects.toThrow(/membership_roles_check/);
  });

  it('gives a disabled account no roles', async () => {
    const workspaceId = await scratch.workspace(db);
    const { accountId } = await account(fresh());
    await addMembership(auth, { accountId, workspaceId, roles: ['supervisor'] });
    await auth.query(sql`update auth.account set disabled_at = now() where id = ${accountId}`);
    expect(await rolesIn(auth, accountId, workspaceId)).toEqual([]);
  });
});

describe('sessions (moved to shearpath_auth from #177)', () => {
  const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
  const limits = { maxAgeMs: 12 * 3_600_000, idleMs: 15 * 60_000 };

  it('stores only the token’s hash, and finds the session again by its token', async () => {
    const workspace = await scratch.workspace(db);
    const token = await openSession(auth, { workspaceId: workspace, sharedDevice: true });
    expect(await count(`SELECT count(*) FROM auth.session WHERE token_hash = decode('${hashOf(token)}', 'hex') AND workspace_id = '${workspace}' AND shared_device AND user_id IS NULL`)).toBe(1);
    expect(await resolveSession(auth, token, limits)).toEqual({ id: expect.any(String), workspaceId: workspace, userId: null, sharedDevice: true, account: null, roles: null, mustChangePassword: false });
    expect(await resolveSession(auth, 'B'.repeat(43), limits)).toBeUndefined();
    expect(await resolveSession(auth, undefined, limits)).toBeUndefined();
  });

  it('moves a demo session to another workspace, but never a signed-in one', async () => {
    const from = await scratch.workspace(db);
    const to = await scratch.workspace(db);
    const demo = await openSession(auth, { workspaceId: from, sharedDevice: false });
    expect(await moveDemoSession(auth, demo, to)).toBe(true);
    expect((await resolveSession(auth, demo, limits))?.workspaceId).toBe(to);
    const { accountId } = await account(fresh());
    const signedIn = await openSession(auth, { workspaceId: from, sharedDevice: false, userId: accountId });
    expect(await moveDemoSession(auth, signedIn, to)).toBe(false);
    expect((await resolveSession(auth, signedIn, limits))?.workspaceId).toBe(from);
  });

  it('refuses an expired or revoked session', async () => {
    const token = await openSession(auth, { workspaceId: await scratch.workspace(db), sharedDevice: false });
    await psql(db, `UPDATE auth.session SET created_at = now() - interval '2 hours' WHERE token_hash = decode('${hashOf(token)}', 'hex')`);
    expect(await resolveSession(auth, token, { ...limits, maxAgeMs: 3 * 3_600_000 })).toBeDefined();
    expect(await resolveSession(auth, token, { ...limits, maxAgeMs: 3_600_000 })).toBeUndefined();
    await psql(db, `UPDATE auth.session SET revoked_at = now() WHERE token_hash = decode('${hashOf(token)}', 'hex')`);
    expect(await resolveSession(auth, token, limits)).toBeUndefined();
  });

  const idleFor = (token: string, minutes: number) =>
    psql(db, `UPDATE auth.session SET last_used_at = now() - interval '${minutes} minutes' WHERE token_hash = decode('${hashOf(token)}', 'hex')`);

  it("ends a shared device's session after the idle limit, and never a personal device's", async () => {
    const workspace = await scratch.workspace(db);
    const shared = await openSession(auth, { workspaceId: workspace, sharedDevice: true });
    const personal = await openSession(auth, { workspaceId: workspace, sharedDevice: false });
    await idleFor(shared, 14);
    await idleFor(personal, 600);
    expect(await resolveSession(auth, personal, limits)).toBeDefined();
    // Used at 14 minutes idle: the clock starts again.
    expect(await resolveSession(auth, shared, limits)).toBeDefined();
    expect(await resolveSession(auth, shared, limits)).toBeDefined();
    await idleFor(shared, 16);
    expect(await resolveSession(auth, shared, limits)).toBeUndefined();
  });

  it("doesn't count a socket's check as use", async () => {
    const token = await openSession(auth, { workspaceId: await scratch.workspace(db), sharedDevice: true });
    await idleFor(token, 10);
    expect(await resolveSession(auth, token, limits, { touch: false })).toBeDefined();
    await idleFor(token, 16);
    expect(await resolveSession(auth, token, limits, { touch: false })).toBeUndefined();
  });

  it("gives a signed-in session its account and its roles in the session's workspace, and none to a disabled account", async () => {
    const workspace = await scratch.workspace(db);
    const elsewhere = await scratch.workspace(db);
    const username = fresh('dana');
    const { accountId } = await account(username);
    await addMembership(auth, { accountId, workspaceId: workspace, roles: ['planner', 'supervisor'] });
    const token = await openSession(auth, { workspaceId: workspace, sharedDevice: false, userId: accountId });
    expect(await resolveSession(auth, token, limits)).toMatchObject({ userId: accountId, account: { username, displayName: 'Dana Planner' }, roles: ['planner', 'supervisor'] });
    const outside = await openSession(auth, { workspaceId: elsewhere, sharedDevice: false, userId: accountId });
    expect((await resolveSession(auth, outside, limits))?.roles).toEqual([]);
    await auth.query(sql`update auth.account set disabled_at = now() where id = ${accountId}`);
    expect(await resolveSession(auth, token, limits)).toBeUndefined();
  });

  it('revokes a session at once, and reports which of several are live', async () => {
    const workspace = await scratch.workspace(db);
    const [one, two, three] = [
      await openSession(auth, { workspaceId: workspace, sharedDevice: false }),
      await openSession(auth, { workspaceId: workspace, sharedDevice: true }),
      await openSession(auth, { workspaceId: workspace, sharedDevice: false }),
    ];
    const ids = await Promise.all([one, two, three].map(async (token) => (await resolveSession(auth, token, limits))!.id));
    expect(await revokeSession(auth, one)).toBe(ids[0]);
    expect(await revokeSession(auth, one)).toBeUndefined();
    expect(await revokeSession(auth, 'not a token')).toBeUndefined();
    await idleFor(two, 20);
    expect(await liveSessionIds(auth, ids, limits)).toEqual(new Set([ids[2]]));
    expect(await liveSessionIds(auth, [], limits)).toEqual(new Set());
  });
});

describe('sign-in (ADR 0022)', () => {
  const limits = { maxAgeMs: 12 * 3_600_000, idleMs: 15 * 60_000 };
  const member = async (roles: ('planner' | 'operator')[] = ['operator']) => {
    const username = fresh('signer');
    const { accountId } = await account(username);
    const workspaceId = await scratch.workspace(db);
    await addMembership(auth, { accountId, workspaceId, roles });
    return { username, accountId, workspaceId };
  };

  it("opens a new session in the account's workspace, on a shared device unless told otherwise, revoking the one it replaces", async () => {
    const { username, accountId, workspaceId } = await member();
    const before = await openSession(auth, { workspaceId: await scratch.workspace(db), sharedDevice: false });
    const signedIn = await signIn(auth, { username: username.toUpperCase(), password: 'correct horse battery staple', sharedDevice: true, replacing: before }, throttle, everyActive);
    expect(signedIn).toMatchObject({ workspaceId, accountId });
    expect(await resolveSession(auth, signedIn.token, limits)).toMatchObject({ userId: accountId, sharedDevice: true, roles: ['operator'] });
    expect(await resolveSession(auth, before, limits)).toBeUndefined();
  });

  it("refuses a wrong password and an unknown username alike, without saying which", async () => {
    const { username } = await member();
    expect(await refusalOf(signIn(auth, { username, password: 'wrong horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
    expect(await refusalOf(signIn(auth, { username: fresh('ghost'), password: 'correct horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
    expect(await refusalOf(signIn(auth, { username: 'not a username!', password: 'x', sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
    expect(await refusalOf(signIn(auth, { username, password: undefined, sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
  });

  it('refuses a disabled account, and one with no workspace, only to the right password', async () => {
    const disabled = await member();
    await auth.query(sql`update auth.account set disabled_at = now() where id = ${disabled.accountId}`);
    expect(await refusalOf(signIn(auth, { username: disabled.username, password: 'wrong horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
    expect(await refusalOf(signIn(auth, { username: disabled.username, password: 'correct horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('account-disabled');
    const loner = fresh('loner');
    await account(loner);
    expect(await refusalOf(signIn(auth, { username: loner, password: 'correct horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('no-workspace');
    expect(await count(`SELECT count(*) FROM auth.session WHERE user_id = '${disabled.accountId}'`)).toBe(0);
  });

  it('opens a session with no workspace for an account in several, to pick one next (#182)', async () => {
    const busy = await member();
    await addMembership(auth, { accountId: busy.accountId, workspaceId: await scratch.workspace(db), roles: ['planner'] });
    const signedIn = await signIn(auth, { username: busy.username, password: 'correct horse battery staple', sharedDevice: false }, throttle, everyActive);
    expect(signedIn.workspaceId).toBeNull();
    expect(await resolveSession(auth, signedIn.token, limits)).toMatchObject({ workspaceId: null, userId: busy.accountId, roles: [] });
    // A demo session always has a workspace: the database holds that line.
    await expect(auth.query(sql`insert into auth.session (token_hash, workspace_id, shared_device) values (decode(${'11'.repeat(32)}, 'hex'), null, false)`)).rejects.toThrow(/session_workspace_or_user/);
  });
});

describe('a password change and switching workspace (#182)', () => {
  const limits = { maxAgeMs: 12 * 3_600_000, idleMs: 15 * 60_000 };
  const NEW = 'a brand new passphrase';
  async function signedInAs(roles: ('planner' | 'operator')[] = ['planner'], mustChangePassword = false) {
    const username = fresh('self-service-user');
    const { accountId } = await createAccount(auth, { username, displayName: 'Sam Self', password: 'correct horse battery staple', mustChangePassword });
    const workspaceId = await scratch.workspace(db);
    await addMembership(auth, { accountId, workspaceId, roles });
    const { token } = await signIn(auth, { username, password: 'correct horse battery staple', sharedDevice: false }, throttle, everyActive);
    return { username, accountId, workspaceId, token, session: (await resolveSession(auth, token, limits))! };
  }

  it('clears a temporary password, ends every session of the account and opens a new one in the same workspace', async () => {
    const me = await signedInAs(['planner'], true);
    expect(me.session.mustChangePassword).toBe(true);
    const elsewhere = (await signIn(auth, { username: me.username, password: 'correct horse battery staple', sharedDevice: true }, throttle, everyActive)).token;
    const changed = await changePassword(auth, me.session, { currentPassword: 'correct horse battery staple', newPassword: NEW }, throttle);
    expect(new Set(changed.revoked)).toEqual(new Set([me.session.id, (await auth.query<{ id: string }>(sql`select id from auth.session where token_hash = decode(${createHash('sha256').update(elsewhere).digest('hex')}, 'hex')`))[0]!.id]));
    expect(await resolveSession(auth, me.token, limits)).toBeUndefined();
    expect(await resolveSession(auth, elsewhere, limits)).toBeUndefined();
    expect(await resolveSession(auth, changed.token, limits)).toMatchObject({ workspaceId: me.workspaceId, mustChangePassword: false, sharedDevice: false });
    expect(await refusalOf(signIn(auth, { username: me.username, password: 'correct horse battery staple', sharedDevice: true }, throttle, everyActive))).toBe('sign-in-failed');
    await signIn(auth, { username: me.username, password: NEW, sharedDevice: true }, throttle, everyActive);
  });

  it('refuses a wrong current password, a new one breaking the rule, the same one, and a demo session', async () => {
    const me = await signedInAs();
    expect(await refusalOf(changePassword(auth, me.session, { currentPassword: 'wrong horse battery staple', newPassword: NEW }, throttle))).toBe('wrong-password');
    expect(await refusalOf(changePassword(auth, me.session, { currentPassword: 'correct horse battery staple', newPassword: 'short' }, throttle))).toBe('password-too-short');
    expect(await refusalOf(changePassword(auth, me.session, { currentPassword: 'correct horse battery staple', newPassword: me.username }, throttle))).toBe('password-is-username');
    expect(await refusalOf(changePassword(auth, me.session, { currentPassword: 'correct horse battery staple', newPassword: 'correct horse battery staple' }, throttle))).toBe('password-unchanged');
    const demo = await resolveSession(auth, await openSession(auth, { workspaceId: me.workspaceId, sharedDevice: false }), limits);
    expect(await refusalOf(changePassword(auth, demo, { currentPassword: 'x', newPassword: NEW }, throttle))).toBe('session-required');
    expect(await refusalOf(changePassword(auth, undefined, { currentPassword: 'x', newPassword: NEW }, throttle))).toBe('session-required');
    expect(await resolveSession(auth, me.token, limits)).toBeDefined();
  });

  it('switches to another of the account’s workspaces with a new session, and refuses one it isn’t a member of', async () => {
    const me = await signedInAs(['planner']);
    const other = await scratch.workspace(db);
    await addMembership(auth, { accountId: me.accountId, workspaceId: other, roles: ['operator'] });
    expect(await refusalOf(switchWorkspace(auth, me.session, me.token, await scratch.workspace(db)))).toBe('not-a-member');
    const switched = await switchWorkspace(auth, me.session, me.token, other);
    expect(switched.revoked).toEqual([me.session.id]);
    expect(await resolveSession(auth, me.token, limits)).toBeUndefined();
    expect(await resolveSession(auth, switched.token, limits)).toMatchObject({ workspaceId: other, roles: ['operator'] });
    // The old session is gone: it can't switch again.
    expect(await refusalOf(switchWorkspace(auth, me.session, me.token, me.workspaceId))).toBe('session-required');
  });

  it('refuses to switch before a temporary password is changed', async () => {
    const me = await signedInAs(['planner'], true);
    expect(await refusalOf(switchWorkspace(auth, me.session, me.token, me.workspaceId))).toBe('password-change-required');
  });

  it('gives no socket to a session whose password must change', async () => {
    const me = await signedInAs(['planner'], true);
    expect(await liveSessionIds(auth, [me.session.id], limits)).toEqual(new Set());
  });
});

describe('the bootstrap (ADR 0022)', () => {
  it('creates a real workspace and its administrator, and again a further one', async () => {
    const first = await bootstrapWorkspace(app, auth, { workspaceName: 'Acme Sheet Metal', username: fresh('admin'), displayName: 'Ada Admin', password: 'correct horse battery staple' });
    expect(await psql(db, `SELECT name, fictional, retired_at IS NULL FROM platform.workspace WHERE id = '${first.workspaceId}'`)).toBe('Acme Sheet Metal|f|t\n');
    expect(await membershipsOf(auth, first.accountId)).toEqual([{ workspaceId: first.workspaceId, roles: ['administrator'] }]);
    expect(await count(`SELECT count(*) FROM auth.account WHERE id = '${first.accountId}' AND NOT must_change_password`)).toBe(1);

    const second = await bootstrapWorkspace(app, auth, { workspaceName: 'Acme Second Plant', username: fresh('admin'), displayName: 'Bo Admin', password: 'another long passphrase' });
    expect(second.workspaceId).not.toBe(first.workspaceId);
  });

  it('refuses an existing username, in any case, and creates nothing', async () => {
    const username = fresh('taken');
    await account(username);
    const before = await count('SELECT count(*) FROM platform.workspace');
    const refused = bootstrapWorkspace(app, auth, { workspaceName: 'Another', username: username.toUpperCase(), displayName: 'X', password: 'correct horse battery staple' });
    expect(await refusalOf(refused)).toBe('username-taken');
    expect(await refusalOf(bootstrapWorkspace(app, auth, { workspaceName: 'Another', username: fresh(), displayName: 'X', password: 'too short' }))).toBe('password-too-short');
    expect(await refusalOf(bootstrapWorkspace(app, auth, { workspaceName: ' ', username: fresh(), displayName: 'X', password: 'correct horse battery staple' }))).toBe('invalid-workspace');
    expect(await count('SELECT count(*) FROM platform.workspace')).toBe(before);
  });
});

describe('shearpath_auth and shearpath_app (ADR 0020)', () => {
  it('is a plain login role: no superuser, no BYPASSRLS, no role it can create', async () => {
    expect(await psql(db, `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'shearpath_auth'`)).toBe('t|f|f|f|f\n');
  });

  it('lets shearpath_auth reach the auth schema and no business table', async () => {
    const grants = await psql(db, `SELECT DISTINCT table_schema || '.' || table_name || ' ' || privilege_type FROM information_schema.role_table_grants WHERE grantee = 'shearpath_auth' AND table_schema <> 'auth' ORDER BY 1`);
    // Which migrations are applied, for the api's startup check (ADR 0019), and recording the
    // administrators' changes in the outbox (#184): no business table, and nothing to read there.
    expect(grants.trim().split('\n')).toEqual(['platform.outbox_event INSERT', 'public.schema_migrations SELECT']);
    await expect(openDatabase(await databaseConfig(db, 'shearpath_auth')).then((pool) => pool.end())).resolves.toBeUndefined();
    for (const table of ['platform.workspace', 'platform.outbox_event', 'inventory.lot', 'ledger.stock_line', 'ordering."order"', 'production.station']) {
      await expect(auth.query({ text: `select 1 from ${table} limit 1`, values: [] })).rejects.toThrow(/permission denied/);
    }
  });

  it('records outbox events only in the workspace its transaction is scoped to (#184)', async () => {
    const [one, two] = [await scratch.workspace(db), await scratch.workspace(db)];
    const insert = (workspace: string | null) =>
      auth.transaction('read committed', async (tx) => {
        await tx.query(sql`select set_config('app.workspace_id', ${one}, true)`);
        await tx.query(
          workspace === null
            ? sql`insert into platform.outbox_event (type, schema_version, payload) values ('MemberRemoved', 1, '{}')`
            : sql`insert into platform.outbox_event (workspace_id, type, schema_version, payload) values (${workspace}, 'MemberRemoved', 1, '{}')`,
        );
      });
    await insert(null);
    await insert(one);
    await expect(insert(two)).rejects.toThrow(/row-level security/);
    await expect(auth.query(sql`insert into platform.outbox_event (type, schema_version, payload) values ('MemberRemoved', 1, '{}')`)).rejects.toThrow();
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${one}'`)).toBe(2);
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${two}'`)).toBe(0);
  });

  it('sees every workspace’s sessions and memberships, which it needs before knowing the workspace', async () => {
    const one = await scratch.workspace(db);
    const two = await scratch.workspace(db);
    await openSession(auth, { workspaceId: one, sharedDevice: false });
    await openSession(auth, { workspaceId: two, sharedDevice: false });
    const rows = await auth.query<{ workspace_id: string }>(sql`select distinct workspace_id from auth.session where workspace_id in (${one}, ${two})`);
    expect(rows.map((row) => row.workspace_id).sort()).toEqual([one, two].sort());
  });

  it('gives shearpath_app no access to the auth schema: sessions included', async () => {
    for (const table of ['auth.session', 'auth.account', 'auth.membership', 'auth.attempt']) {
      await expect(app.query({ text: `select 1 from ${table} limit 1`, values: [] })).rejects.toThrow(/permission denied/);
    }
    const workspace = await scratch.workspace(db);
    await expect(
      app.query(sql`insert into auth.session (token_hash, workspace_id, shared_device) values (decode(${'00'.repeat(32)}, 'hex'), ${workspace}, false)`),
    ).rejects.toThrow(/permission denied/);
    expect(await count(`SELECT count(*) FROM information_schema.role_table_grants WHERE grantee = 'shearpath_app' AND table_schema = 'auth'`)).toBe(0);
    expect(await count(`SELECT count(*) FROM information_schema.column_privileges WHERE grantee = 'shearpath_app' AND table_schema = 'auth'`)).toBe(0);
  });
});

describe('host commands on an account (#184)', () => {
  const events = async (type: string, accountId: string) =>
    (await psql(db, `SELECT workspace_id FROM platform.outbox_event WHERE type = '${type}' AND payload->>'accountId' = '${accountId}' ORDER BY workspace_id`)).trim().split('\n').filter(Boolean);

  it('disables an account everywhere: no sign-in, every session ended, an event in each workspace; again changes nothing', async () => {
    const [one, two] = [await scratch.workspace(db), await scratch.workspace(db)];
    const username = fresh('host-disable');
    const { accountId } = await account(username);
    await addMembership(auth, { accountId, workspaceId: one, roles: ['administrator'] });
    await addMembership(auth, { accountId, workspaceId: two, roles: ['planner'] });
    const sessions = [await openSession(auth, { workspaceId: one, sharedDevice: false, userId: accountId }), await openSession(auth, { workspaceId: two, sharedDevice: false, userId: accountId })];

    const disabled = await disableAccount(auth, username.toUpperCase());
    expect(disabled).toMatchObject({ accountId, workspaces: [one, two].sort(), withoutAdministrator: [one] });
    expect(disabled.revoked).toHaveLength(2);
    for (const token of sessions) expect(await resolveSession(auth, token, { maxAgeMs: 3_600_000, idleMs: 900_000 })).toBeUndefined();
    expect(await refusalOf(signIn(auth, { username, password: 'correct horse battery staple', sharedDevice: false }, throttle, everyActive))).toBe('account-disabled');
    expect(await events('AccountDisabled', accountId)).toEqual([one, two].sort());
    expect(await count(`SELECT count(*) FROM auth.membership WHERE account_id = '${accountId}'`)).toBe(2);

    expect((await disableAccount(auth, username)).revoked).toEqual([]);
    expect(await events('AccountDisabled', accountId)).toHaveLength(2);
    expect(await refusalOf(disableAccount(auth, 'no-such-account'))).toBe('account-not-found');
  });

  it('retries a host command that conflicts with a concurrent one, rather than failing (#199)', async () => {
    // Administrators of one workspace disabled all at once: each reads the others' memberships,
    // so under SERIALIZABLE some conflict (40001) and must be run again.
    // At worst only one contender commits per round, so the last can need as many attempts as
    // there are contenders. Keep the count below the default retry budget (5 attempts, in
    // packages/platform/src/unit-of-work.ts), or a slow runner exhausts it by construction (#243).
    const workspaceId = await scratch.workspace(db);
    const usernames = Array.from({ length: 4 }, () => fresh('host-race'));
    for (const username of usernames) {
      const { accountId } = await account(username);
      await addMembership(auth, { accountId, workspaceId, roles: ['administrator'] });
    }
    const results = await Promise.all(usernames.map((username) => disableAccount(auth, username)));
    expect(results.map((result) => result.workspaces)).toEqual(usernames.map(() => [workspaceId]));
    // Exactly one of them, the last to commit, left the workspace without an administrator.
    expect(results.filter((result) => result.withoutAdministrator.length > 0)).toHaveLength(1);
    expect(await count(`SELECT count(*) FROM auth.account a JOIN auth.membership m ON m.account_id = a.id WHERE m.workspace_id = '${workspaceId}' AND a.disabled_at IS NULL`)).toBe(0);
  });

  it('deletes an account, its memberships and sessions, with an event in each workspace; history keeps its id', async () => {
    const [one, two] = [await scratch.workspace(db), await scratch.workspace(db)];
    const username = fresh('host-delete');
    const { accountId } = await account(username);
    await addMembership(auth, { accountId, workspaceId: one, roles: ['planner'] });
    await addMembership(auth, { accountId, workspaceId: two, roles: ['operator'] });
    await openSession(auth, { workspaceId: one, sharedDevice: false, userId: accountId });

    const deleted = await deleteAccount(auth, username);
    expect(deleted).toMatchObject({ accountId, workspaces: [one, two].sort(), withoutAdministrator: [] });
    expect(deleted.revoked).toHaveLength(1);
    for (const table of ['auth.account WHERE id', 'auth.membership WHERE account_id', 'auth.session WHERE user_id']) {
      expect(await count(`SELECT count(*) FROM ${table} = '${accountId}'`)).toBe(0);
    }
    expect(await events('AccountDeleted', accountId)).toEqual([one, two].sort());
    expect(await usernameTaken(auth, username)).toBe(false);
  });

  it('refuses to delete the last administrator able to sign in, but not one already disabled', async () => {
    const workspace = await scratch.workspace(db);
    const username = fresh('host-last');
    const { accountId } = await account(username);
    await addMembership(auth, { accountId, workspaceId: workspace, roles: ['administrator'] });
    expect(await refusalOf(deleteAccount(auth, username))).toBe('last-administrator');
    expect(await count(`SELECT count(*) FROM auth.account WHERE id = '${accountId}'`)).toBe(1);
    expect(await events('AccountDeleted', accountId)).toEqual([]);

    await disableAccount(auth, username);
    await deleteAccount(auth, username);
    expect(await count(`SELECT count(*) FROM auth.account WHERE id = '${accountId}'`)).toBe(0);
  });
});
