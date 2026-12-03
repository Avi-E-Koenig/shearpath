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
  rolesIn,
  usernameTaken,
  verifyPassword,
} from '../../src/index.ts';

// The Auth context against PostgreSQL (ADR 0020, ADR 0022): accounts, memberships, sessions and the
// bootstrap, as shearpath_auth, and what that role and shearpath_app can and can't reach.

const scratch = scratchDatabases();
let db: string;
let auth: Database;
let app: Database;

beforeAll(async () => {
  db = await scratch.migrated();
  auth = await scratch.pool(db, 'shearpath_auth');
  app = await scratch.pool(db, 'shearpath_app');
});
afterAll(() => scratch.cleanUp());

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
  const limits = { maxAgeMs: 12 * 3_600_000 };

  it('stores only the token’s hash, and finds the session again by its token', async () => {
    const workspace = await scratch.workspace(db);
    const token = await openSession(auth, { workspaceId: workspace, sharedDevice: true });
    expect(await count(`SELECT count(*) FROM auth.session WHERE token_hash = decode('${hashOf(token)}', 'hex') AND workspace_id = '${workspace}' AND shared_device AND user_id IS NULL`)).toBe(1);
    expect(await resolveSession(auth, token, limits)).toEqual({ id: expect.any(String), workspaceId: workspace, userId: null, sharedDevice: true });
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
    expect(await resolveSession(auth, token, { maxAgeMs: 3 * 3_600_000 })).toBeDefined();
    expect(await resolveSession(auth, token, { maxAgeMs: 3_600_000 })).toBeUndefined();
    await psql(db, `UPDATE auth.session SET revoked_at = now() WHERE token_hash = decode('${hashOf(token)}', 'hex')`);
    expect(await resolveSession(auth, token, limits)).toBeUndefined();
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
    const grants = await psql(db, `SELECT DISTINCT table_schema || '.' || table_name FROM information_schema.role_table_grants WHERE grantee = 'shearpath_auth' ORDER BY 1`);
    // And which migrations are applied, for the api's startup check (ADR 0019): not a business table.
    expect(grants.trim().split('\n')).toEqual(['auth.account', 'auth.attempt', 'auth.membership', 'auth.session', 'public.schema_migrations']);
    await expect(openDatabase(await databaseConfig(db, 'shearpath_auth')).then((pool) => pool.end())).resolves.toBeUndefined();
    for (const table of ['platform.workspace', 'platform.outbox_event', 'inventory.lot', 'ledger.stock_line', 'ordering."order"', 'production.station']) {
      await expect(auth.query({ text: `select 1 from ${table} limit 1`, values: [] })).rejects.toThrow(/permission denied/);
    }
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
