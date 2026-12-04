import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addMembership, createAccount, deleteAccount, disableAccount } from '@shearpath/auth';
import type { Role } from '@shearpath/contracts';
import { psql, scratchDatabases } from '@shearpath/db';
import { createWorkspace, type Database, type WorkspaceId } from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { SESSION_COOKIE } from '../../src/http/workspace.ts';
import { LiveLink } from '../../src/live/live-link.ts';

// #184 out of demo mode, as prod runs it: an administrator manages their own workspace's members,
// and their powers end at that workspace, an account that also belongs to another included. Each
// change takes effect at once and is an outbox event with the administrator as actor; no password
// or hash goes into an event or the log.

const PASSWORD = 'a perfectly fine passphrase';
const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let authPool: Database;
let url: string;
const sockets: Socket[] = [];
let output = '';
/** Every temporary password a response showed, to look for in the log. */
const shown: string[] = [];

beforeAll(async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubEnv('LIVE_SESSION_CHECK_SECONDS', '3600');
  // Everything the api writes to the log, to look for passwords and hashes in it.
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    vi.spyOn(stream, 'write').mockImplementation(((chunk: string | Uint8Array, ...rest: unknown[]) => {
      output += String(chunk);
      return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof stream.write);
  }
  db = await scratch.migrated();
  appPool = await scratch.pool(db, 'shearpath_app');
  authPool = await scratch.pool(db, 'shearpath_auth');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(appPool)
    .overrideProvider(AUTH_DATABASE)
    .useValue(authPool)
    .compile();
  app = module.createNestApplication();
  configureApp(app);
  await app.listen(0);
  url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await vi.waitFor(() => expect(app.get(LiveLink).listening).toBe(true), { timeout: 10_000 });
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await app.close();
  await scratch.cleanUp();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const http = () => request(app.getHttpServer());
const plant = (name: string) => createWorkspace(appPool, { name, fictional: false });

/** An account with these roles in each workspace, its password chosen (not temporary). */
async function person(memberships: [WorkspaceId, Role[]][], displayName = 'Pat Person') {
  const username = `person-${randomUUID().slice(0, 8)}`;
  const { accountId } = await createAccount(authPool, { username, displayName, password: PASSWORD, mustChangePassword: false });
  for (const [workspaceId, roles] of memberships) await addMembership(authPool, { accountId, workspaceId, roles });
  return { username, accountId };
}

const cookieOf = (response: request.Response) =>
  ([] as string[])
    .concat(response.headers['set-cookie'] ?? [])
    .find((line) => line.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1)
    .split(';')[0];

/** Signs in and enters the workspace, picking it when the account has several. Returns the session token. */
async function signInTo(username: string, workspaceId: WorkspaceId, password = PASSWORD): Promise<string> {
  const signedIn = await http().post('/api/v1/session/sign-in').send({ username, password }).expect(200);
  const token = cookieOf(signedIn)!;
  if ((signedIn.body as { workspaceId: string | null }).workspaceId === workspaceId) return token;
  return cookieOf(await http().post('/api/v1/session/workspace').set('Cookie', `${SESSION_COOKIE}=${token}`).send({ workspaceId }).expect(200))!;
}

/** A call in a role, with the session's cookie. */
const as = (token: string, role: Role) => ({
  get: (path: string) => http().get(`/api/v1${path}`).set('Cookie', `${SESSION_COOKIE}=${token}`).set('Acting-Role', role),
  post: (path: string, body: object = {}) => http().post(`/api/v1${path}`).set('Cookie', `${SESSION_COOKIE}=${token}`).set('Acting-Role', role).send(body),
  put: (path: string, body: object) => http().put(`/api/v1${path}`).set('Cookie', `${SESSION_COOKIE}=${token}`).set('Acting-Role', role).send(body),
  delete: (path: string) => http().delete(`/api/v1${path}`).set('Cookie', `${SESSION_COOKIE}=${token}`).set('Acting-Role', role),
});
const admin = (token: string) => as(token, 'administrator');

/** Whether a session still serves requests: GET /session answers 401 once it is revoked. */
const live = async (token: string) => (await http().get('/api/v1/session').set('Cookie', `${SESSION_COOKIE}=${token}`)).status === 200;

const events = async (workspaceId: WorkspaceId, type: string) =>
  (await psql(db, `SELECT payload::text FROM platform.outbox_event WHERE workspace_id = '${workspaceId}' AND type = '${type}' ORDER BY id`))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

function socketWith(token: string) {
  const socket = connectClient(url, { transports: ['websocket'], reconnection: false, extraHeaders: { cookie: `${SESSION_COOKIE}=${token}` } });
  sockets.push(socket);
  const connected = new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));
  return { connected, disconnected };
}

/** A workspace with its administrator, signed in. */
async function administered(name: string) {
  const workspaceId = await plant(name);
  const ada = await person([[workspaceId, ['administrator']]], 'Ada Admin');
  const token = await signInTo(ada.username, workspaceId);
  return { workspaceId, ada, token };
}

describe('who may call the administrator endpoints (#184)', () => {
  it('lets only the administrator in, and keeps the administrator out of business endpoints', async () => {
    const { workspaceId, token } = await administered('Roles plant');
    const pat = await person([[workspaceId, ['planner']]]);
    const patToken = await signInTo(pat.username, workspaceId);
    expect((await as(patToken, 'planner').get('/admin/members').expect(403)).body.code).toBe('role-not-allowed');
    expect((await as(patToken, 'administrator').get('/admin/members').expect(403)).body.code).toBe('role-not-held');
    expect((await admin(token).get('/inventory/lots').expect(403)).body.code).toBe('role-not-allowed');
    expect((await admin(token).post('/admin/members', { username: 'x-not-made', displayName: 'X', roles: ['planner'] }).set('Cookie', '').expect(401)).body.code).toBe(
      'session-required',
    );
  });
});

describe('the administrator’s own workspace (#184)', () => {
  it('lists the members, and creates one with a temporary password shown once and kept only as its hash', async () => {
    const { workspaceId, ada, token } = await administered('Create plant');
    const created = await admin(token).post('/admin/members', { username: 'Nia.New', displayName: 'Nia New', roles: ['operator', 'planner'] }).expect(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const { member, temporaryPassword } = created.body as { member: { accountId: string }; temporaryPassword: string };
    expect(member).toMatchObject({ username: 'nia.new', displayName: 'Nia New', roles: ['planner', 'operator'], mustChangePassword: true, disabled: false });
    expect(temporaryPassword).toMatch(/^[A-Za-z0-9_-]{20}$/);
    shown.push(temporaryPassword);

    // Kept only as an argon2id hash, nowhere in plain text.
    expect(await psql(db, `SELECT password_hash LIKE '$argon2id$%' FROM auth.account WHERE id = '${member.accountId}'`)).toBe('t\n');
    expect(await psql(db, `SELECT count(*) FROM auth.account WHERE password_hash LIKE '%${temporaryPassword}%'`)).toBe('0\n');
    expect(await psql(db, `SELECT count(*) FROM platform.outbox_event WHERE payload::text LIKE '%${temporaryPassword}%' OR payload::text LIKE '%argon2%'`)).toBe('0\n');

    expect(await events(workspaceId, 'MemberAdded')).toEqual([
      {
        accountId: member.accountId,
        username: 'nia.new',
        displayName: 'Nia New',
        roles: ['planner', 'operator'],
        newAccount: true,
        by: { role: 'administrator', name: 'Ada Admin', userId: ada.accountId },
      },
    ]);
    const listed = (await admin(token).get('/admin/members').expect(200)).body as { members: { username: string; roles: string[] }[] };
    expect(listed.members.map((found) => [found.username, found.roles])).toEqual([
      ['nia.new', ['planner', 'operator']],
      [ada.username, ['administrator']],
    ]);

    // The new member signs in with it, and must change it first.
    const signedIn = await http().post('/api/v1/session/sign-in').send({ username: 'nia.new', password: temporaryPassword }).expect(200);
    expect(signedIn.body).toMatchObject({ workspaceId, mustChangePassword: true });

    expect((await admin(token).post('/admin/members', { username: 'nia.new', displayName: 'Again', roles: ['planner'] }).expect(409)).body.code).toBe('username-taken');
    expect((await admin(token).post('/admin/members', { username: 'Nia New', displayName: 'Bad', roles: ['planner'] }).expect(422)).body.code).toBe('invalid-account');
    expect((await admin(token).post('/admin/members', { username: 'no-roles', displayName: 'No roles', roles: [] }).expect(400)).body.code).toBe('validation-failed');
    // A display name is recorded beside claims and decisions, which keep 100 characters (#199).
    const long = await admin(token).post('/admin/members', { username: 'long-name', displayName: 'N'.repeat(101), roles: ['planner'] }).expect(400);
    expect(long.body).toMatchObject({ code: 'validation-failed', errors: [{ path: 'displayName' }] });
    await admin(token).post('/admin/members', { username: 'long-enough', displayName: 'N'.repeat(100), roles: ['planner'] }).expect(201);
  });

  it('adds an existing account by username, leaving its password and other workspaces alone', async () => {
    const { workspaceId, ada, token } = await administered('Add plant');
    const elsewhere = await plant('Elsewhere plant');
    const ola = await person([[elsewhere, ['warehouse']]]);
    const added = await admin(token).post('/admin/members/existing', { username: ola.username.toUpperCase(), roles: ['supervisor'] }).expect(201);
    expect(added.body).toMatchObject({ accountId: ola.accountId, roles: ['supervisor'], mustChangePassword: false });
    expect(await psql(db, `SELECT roles::text FROM auth.membership WHERE account_id = '${ola.accountId}' AND workspace_id = '${elsewhere}'`)).toBe('{warehouse}\n');
    expect(await signInTo(ola.username, workspaceId)).toBeTruthy();
    expect(await events(workspaceId, 'MemberAdded')).toEqual([
      expect.objectContaining({ accountId: ola.accountId, newAccount: false, by: { role: 'administrator', name: 'Ada Admin', userId: ada.accountId } }),
    ]);
    expect((await admin(token).post('/admin/members/existing', { username: ola.username, roles: ['planner'] }).expect(409)).body.code).toBe('already-a-member');
    expect((await admin(token).post('/admin/members/existing', { username: 'nobody-at-all', roles: ['planner'] }).expect(404)).body.code).toBe('account-not-found');
  });

  it('changes roles and removes members, ending their sessions here at once, sockets too, but not in their other workspace', async () => {
    const { workspaceId, ada, token } = await administered('Change plant');
    const other = await plant('Other plant');
    const sam = await person([[workspaceId, ['operator']], [other, ['planner']]]);
    const here = await signInTo(sam.username, workspaceId);
    const there = await signInTo(sam.username, other);
    const socketHere = socketWith(here);
    const socketThere = socketWith(there);
    await Promise.all([socketHere.connected, socketThere.connected]);

    const changed = await admin(token).put(`/admin/members/${sam.accountId}/roles`, { roles: ['supervisor', 'operator'] }).expect(200);
    expect(changed.body).toMatchObject({ accountId: sam.accountId, roles: ['operator', 'supervisor'] });
    expect(await socketHere.disconnected).toBe('io server disconnect');
    expect(await live(here)).toBe(false);
    expect(await live(there)).toBe(true);
    expect(await events(workspaceId, 'MemberRolesChanged')).toEqual([
      { accountId: sam.accountId, roles: ['operator', 'supervisor'], previousRoles: ['operator'], by: { role: 'administrator', name: 'Ada Admin', userId: ada.accountId } },
    ]);

    const again = await signInTo(sam.username, workspaceId);
    await admin(token).delete(`/admin/members/${sam.accountId}`).expect(204);
    expect(await live(again)).toBe(false);
    expect(await live(there)).toBe(true);
    expect(await psql(db, `SELECT count(*) FROM auth.account WHERE id = '${sam.accountId}'`)).toBe('1\n');
    expect(await events(workspaceId, 'MemberRemoved')).toEqual([{ accountId: sam.accountId, by: { role: 'administrator', name: 'Ada Admin', userId: ada.accountId } }]);
    expect((await admin(token).delete(`/admin/members/${sam.accountId}`).expect(404)).body.code).toBe('member-not-found');
    // Signed in again, the account goes straight to its one remaining workspace.
    const signedIn = await http().post('/api/v1/session/sign-in').send({ username: sam.username, password: PASSWORD }).expect(200);
    expect(signedIn.body).toMatchObject({ workspaceId: other });
    expect(socketThere).toBeTruthy();
  });

  it('resets a password: shown once, every session of the account ends, and the old password stops working', async () => {
    const { workspaceId, ada, token } = await administered('Reset plant');
    const rex = await person([[workspaceId, ['planner']]]);
    const first = await signInTo(rex.username, workspaceId);
    const second = await signInTo(rex.username, workspaceId);
    const socket = socketWith(first);
    await socket.connected;

    const reset = await admin(token).post(`/admin/members/${rex.accountId}/password-reset`).expect(200);
    expect(reset.headers['cache-control']).toBe('no-store');
    const { temporaryPassword } = reset.body as { temporaryPassword: string };
    shown.push(temporaryPassword);
    expect(await socket.disconnected).toBe('io server disconnect');
    expect([await live(first), await live(second)]).toEqual([false, false]);
    await http().post('/api/v1/session/sign-in').send({ username: rex.username, password: PASSWORD }).expect(401);
    const signedIn = await http().post('/api/v1/session/sign-in').send({ username: rex.username, password: temporaryPassword }).expect(200);
    expect(signedIn.body).toMatchObject({ mustChangePassword: true });
    expect(await events(workspaceId, 'MemberPasswordReset')).toEqual([{ accountId: rex.accountId, by: { role: 'administrator', name: 'Ada Admin', userId: ada.accountId } }]);
    expect(await psql(db, `SELECT count(*) FROM platform.outbox_event WHERE payload::text LIKE '%${temporaryPassword}%'`)).toBe('0\n');

    expect((await admin(token).post(`/admin/members/${ada.accountId}/password-reset`).expect(409)).body.code).toBe('own-password-reset');
  });

  it('never refuses its last administrator away: not by demoting or removing themselves', async () => {
    const { workspaceId, ada, token } = await administered('Last plant');
    expect((await admin(token).put(`/admin/members/${ada.accountId}/roles`, { roles: ['planner'] }).expect(409)).body.code).toBe('last-administrator');
    expect((await admin(token).delete(`/admin/members/${ada.accountId}`).expect(409)).body.code).toBe('last-administrator');
    expect(await live(token)).toBe(true);
    expect(await psql(db, `SELECT roles::text FROM auth.membership WHERE account_id = '${ada.accountId}'`)).toBe('{administrator}\n');
    expect(await events(workspaceId, 'MemberRolesChanged')).toEqual([]);

    // A disabled administrator can't sign in, so doesn't count.
    const gone = await person([[workspaceId, ['administrator']]]);
    await psql(db, `UPDATE auth.account SET disabled_at = now() WHERE id = '${gone.accountId}'`);
    expect((await admin(token).put(`/admin/members/${ada.accountId}/roles`, { roles: ['planner'] }).expect(409)).body.code).toBe('last-administrator');

    // With another administrator who can sign in, they may step down; their own sessions here end.
    const bea = await person([[workspaceId, ['administrator']]]);
    await admin(token).put(`/admin/members/${ada.accountId}/roles`, { roles: ['planner', 'administrator'] }).expect(200);
    expect(await live(token)).toBe(false);
    const again = await signInTo(ada.username, workspaceId);
    await admin(again).put(`/admin/members/${ada.accountId}/roles`, { roles: ['planner'] }).expect(200);
    const beaToken = await signInTo(bea.username, workspaceId);
    expect((await admin(beaToken).delete(`/admin/members/${bea.accountId}`).expect(409)).body.code).toBe('last-administrator');
  });
});

describe('an administrator’s powers end at their workspace (#184)', () => {
  it('can’t list, change, remove or reset another workspace’s members, nor create or act in it', async () => {
    const a = await administered('Plant A');
    const b = await administered('Plant B');
    const bOnly = await person([[b.workspaceId, ['planner']]]);

    const listed = (await admin(a.token).get('/admin/members').expect(200)).body as { members: { accountId: string }[] };
    expect(listed.members.map((member) => member.accountId)).toEqual([a.ada.accountId]);
    for (const target of [bOnly.accountId, b.ada.accountId]) {
      expect((await admin(a.token).put(`/admin/members/${target}/roles`, { roles: ['operator'] }).expect(404)).body.code).toBe('member-not-found');
      expect((await admin(a.token).delete(`/admin/members/${target}`).expect(404)).body.code).toBe('member-not-found');
      expect((await admin(a.token).post(`/admin/members/${target}/password-reset`).expect(404)).body.code).toBe('member-not-found');
    }
    // Creating always lands in the administrator's own workspace: B has no new member.
    const created = (await admin(a.token).post('/admin/members', { username: `made-${randomUUID().slice(0, 6)}`, displayName: 'Made', roles: ['planner'] }).expect(201))
      .body as { member: { accountId: string } };
    expect(await psql(db, `SELECT workspace_id FROM auth.membership WHERE account_id = '${created.member.accountId}'`)).toBe(`${a.workspaceId}\n`);
    // Nor can they enter B: they are no member there.
    expect((await http().post('/api/v1/session/workspace').set('Cookie', `${SESSION_COOKIE}=${a.token}`).send({ workspaceId: b.workspaceId }).expect(403)).body.code).toBe(
      'not-a-member',
    );
    expect(await psql(db, `SELECT count(*) FROM auth.membership WHERE workspace_id = '${b.workspaceId}'`)).toBe('2\n');
    expect(await events(b.workspaceId, 'MemberRolesChanged')).toEqual([]);
  });

  it('through an account in both workspaces, changes only its membership here, and can’t reset its password', async () => {
    const a = await administered('Shared A');
    const b = await administered('Shared B');
    const kim = await person([
      [a.workspaceId, ['planner']],
      [b.workspaceId, ['supervisor']],
    ]);
    const kimInB = await signInTo(kim.username, b.workspaceId);

    expect((await admin(a.token).post(`/admin/members/${kim.accountId}/password-reset`).expect(403)).body.code).toBe('account-in-other-workspaces');
    expect(await live(kimInB)).toBe(true);
    await http().post('/api/v1/session/sign-in').send({ username: kim.username, password: PASSWORD }).expect(200);

    await admin(a.token).put(`/admin/members/${kim.accountId}/roles`, { roles: ['operator'] }).expect(200);
    await admin(a.token).delete(`/admin/members/${kim.accountId}`).expect(204);
    expect(await psql(db, `SELECT roles::text FROM auth.membership WHERE account_id = '${kim.accountId}' AND workspace_id = '${b.workspaceId}'`)).toBe('{supervisor}\n');
    expect(await live(kimInB)).toBe(true);
    expect(await events(b.workspaceId, 'MemberRemoved')).toEqual([]);

    // An administrator of both workspaces may reset it; every session ends, B's included.
    const both = await administered('Shared C');
    await addMembership(authPool, { accountId: both.ada.accountId, workspaceId: b.workspaceId, roles: ['administrator'] });
    await addMembership(authPool, { accountId: kim.accountId, workspaceId: both.workspaceId, roles: ['planner'] });
    const bothToken = await signInTo(both.ada.username, both.workspaceId);
    await admin(bothToken).post(`/admin/members/${kim.accountId}/password-reset`).expect(200);
    expect(await live(kimInB)).toBe(false);
  });

  it('holds the administrator role only where the membership grants it', async () => {
    const a = await administered('Held A');
    const b = await plant('Held B');
    await addMembership(authPool, { accountId: a.ada.accountId, workspaceId: b, roles: ['planner'] });
    const inB = await signInTo(a.ada.username, b);
    expect((await admin(inB).get('/admin/members').expect(403)).body.code).toBe('role-not-held');
  });
});

describe('host commands on an account drop its sockets at once (#197)', () => {
  // LIVE_SESSION_CHECK_SECONDS is an hour here: a socket that drops within seconds was dropped by
  // the command, through the per-session rooms, not by the api's live-session check.
  const soon = <T>(promise: Promise<T>) =>
    Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('still connected after 3 s')), 3000))]);

  it('disabling disconnects every socket of every session of the account, and no one else’s', async () => {
    const { workspaceId, token } = await administered('Disable plant');
    const dee = await person([[workspaceId, ['planner']]]);
    const sockets = [socketWith(await signInTo(dee.username, workspaceId)), socketWith(await signInTo(dee.username, workspaceId))];
    const bystander = socketWith(token);
    await Promise.all([...sockets, bystander].map((socket) => socket.connected));

    expect((await disableAccount(authPool, dee.username)).revoked).toHaveLength(2);
    for (const socket of sockets) expect(await soon(socket.disconnected)).toBe('io server disconnect');
    expect(await live(token)).toBe(true);
    expect(await Promise.race([bystander.disconnected, new Promise((resolve) => setTimeout(() => resolve('connected'), 500))])).toBe('connected');
  });

  it('deleting disconnects the account’s sockets too', async () => {
    const { workspaceId } = await administered('Delete plant');
    const del = await person([[workspaceId, ['planner']]]);
    const socket = socketWith(await signInTo(del.username, workspaceId));
    await socket.connected;

    expect((await deleteAccount(authPool, del.username)).revoked).toHaveLength(1);
    expect(await soon(socket.disconnected)).toBe('io server disconnect');
  });
});

describe('what the api logs (#184)', () => {
  it('holds no temporary password and no password hash', () => {
    expect(shown).toHaveLength(2);
    for (const password of [...shown, PASSWORD]) expect(output).not.toContain(password);
    expect(output).not.toMatch(/argon2id/);
  });
});
