import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addMembership, createAccount, openSession } from '@shearpath/auth';
import { psql, scratchDatabases } from '@shearpath/db';
import { createWorkspace, type Database, retireWorkspace, type WorkspaceId } from '@shearpath/platform';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { SESSION_COOKIE } from '../../src/http/workspace.ts';
import { LiveLink } from '../../src/live/live-link.ts';

// #182 out of demo mode, as prod runs it: a temporary password allows nothing but its change
// (REST and live), a password change ends the account's other sessions, the workspace picker
// follows the password, and switching workspace replaces the session without the password.

const TEMPORARY = 'temporary horse battery';
const CHOSEN = 'my own chosen passphrase';
const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let authPool: Database;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubEnv('LIVE_SESSION_CHECK_SECONDS', '3600');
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
  vi.unstubAllEnvs();
});

const http = () => request(app.getHttpServer());
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const named = async (name: string) => createWorkspace(appPool, { name, fictional: false });

/** An account with memberships (planner in each by default), its password temporary or not. */
async function person(workspaces: WorkspaceId[], { temporary = false } = {}) {
  const username = `person-${randomUUID().slice(0, 8)}`;
  const password = temporary ? TEMPORARY : CHOSEN;
  const { accountId } = await createAccount(authPool, { username, displayName: 'Pat Person', password, mustChangePassword: temporary });
  for (const workspaceId of workspaces) await addMembership(authPool, { accountId, workspaceId, roles: ['planner'] });
  return { username, accountId, password };
}

const cookieOf = (response: request.Response) => {
  const line = ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  return line?.slice(SESSION_COOKIE.length + 1).split(';')[0];
};

async function signIn(username: string, password: string) {
  const response = await http().post('/api/v1/session/sign-in').send({ username, password }).expect(200);
  return { token: cookieOf(response)!, body: response.body as { workspaceId: string | null; mustChangePassword: boolean; workspaces: { id: string; name: string }[]; roles: string[] } };
}

const withCookie = (call: request.Test, token: string) => call.set('Cookie', `${SESSION_COOKIE}=${token}`);
const lots = (token: string) => withCookie(http().get('/api/v1/inventory/lots').set('Acting-Role', 'planner'), token);
const session = (token: string) => withCookie(http().get('/api/v1/session'), token);
const changePassword = (token: string, currentPassword: string, newPassword: string) =>
  withCookie(http().post('/api/v1/session/password').send({ currentPassword, newPassword }), token);
const switchTo = (token: string | undefined, workspaceId: string) => {
  const call = http().post('/api/v1/session/workspace').send({ workspaceId });
  return token === undefined ? call : withCookie(call, token);
};

function socketWith(token: string) {
  const socket = connectClient(url, { transports: ['websocket'], reconnection: false, extraHeaders: { cookie: `${SESSION_COOKIE}=${token}` } });
  sockets.push(socket);
  const connected = new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));
  const subscribe = () => socket.timeout(10_000).emitWithAck('subscribe', { topic: 'workspace', role: 'planner' }) as Promise<{ outcome: string }>;
  return { connected, disconnected, subscribe };
}

describe('a temporary password', () => {
  it('allows nothing but its change, over REST and live, until it is changed', async () => {
    const workspace = await named('Temporary plant');
    const { username } = await person([workspace], { temporary: true });
    const { token, body } = await signIn(username, TEMPORARY);
    expect(body).toMatchObject({ workspaceId: workspace, mustChangePassword: true });
    expect((await lots(token).expect(403)).body.code).toBe('password-change-required');
    expect((await switchTo(token, workspace).expect(403)).body.code).toBe('password-change-required');
    await expect(socketWith(token).connected).rejects.toThrow('password-change-required');

    const changed = await changePassword(token, TEMPORARY, CHOSEN).expect(200);
    expect(changed.body).toMatchObject({ workspaceId: workspace, mustChangePassword: false, roles: ['planner'] });
    const fresh = cookieOf(changed)!;
    expect(fresh).not.toBe(token);
    await lots(fresh).expect(200);
    await lots(token).expect(401);
    const browser = socketWith(fresh);
    await browser.connected;
    expect((await browser.subscribe()).outcome).toBe('requery');
  });

  it('drops a subscribe, and its socket, once the password must change', async () => {
    const workspace = await named('Reset plant');
    const { username, accountId } = await person([workspace]);
    const { token } = await signIn(username, CHOSEN);
    const browser = socketWith(token);
    await browser.connected;
    expect((await browser.subscribe()).outcome).toBe('requery');
    // As an administrator's reset will set it (#184).
    await psql(db, `UPDATE auth.account SET must_change_password = true WHERE id = '${accountId}'`);
    void browser.subscribe().catch(() => undefined);
    expect(await browser.disconnected).toBe('io server disconnect');
    expect((await lots(token).expect(403)).body.code).toBe('password-change-required');
  });
});

describe('changing the password', () => {
  it('follows the password rule and needs the current password', async () => {
    const { username } = await person([await named('Rules plant')]);
    const { token } = await signIn(username, CHOSEN);
    expect((await changePassword(token, 'not my password at all', 'another fine passphrase').expect(403)).body.code).toBe('wrong-password');
    expect((await changePassword(token, CHOSEN, 'too short').expect(422)).body.code).toBe('password-too-short');
    expect((await changePassword(token, CHOSEN, username).expect(422)).body.code).toMatch(/password-too-short|password-is-username/);
    expect((await changePassword(token, CHOSEN, CHOSEN).expect(422)).body.code).toBe('password-unchanged');
    // Nothing changed: the session still works, and the old password still signs in.
    await lots(token).expect(200);
    await signIn(username, CHOSEN);
    expect((await http().post('/api/v1/session/password').send({ currentPassword: CHOSEN, newPassword: 'another fine passphrase' }).expect(401)).body.code).toBe('session-required');
  });

  it("ends the account's other sessions and their sockets, at once", async () => {
    const { username } = await person([await named('Two devices plant')]);
    const here = await signIn(username, CHOSEN);
    const there = await signIn(username, CHOSEN);
    const theirs = socketWith(there.token);
    await theirs.connected;
    const changed = await changePassword(here.token, CHOSEN, 'another fine passphrase').expect(200);
    expect(await theirs.disconnected).toBe('io server disconnect');
    await lots(there.token).expect(401);
    await lots(here.token).expect(401);
    await lots(cookieOf(changed)!).expect(200);
    expect((await http().post('/api/v1/session/sign-in').send({ username, password: CHOSEN }).expect(401)).body.code).toBe('sign-in-failed');
  });
});

describe('the workspace picker', () => {
  it('follows the password for an account in several workspaces; one workspace goes straight in', async () => {
    const north = await named('North plant');
    const south = await named('South plant');
    const { username } = await person([north, south]);
    const { token, body } = await signIn(username, CHOSEN);
    expect(body).toMatchObject({ workspaceId: null, roles: [], mustChangePassword: false });
    expect(body.workspaces).toEqual([
      { id: north, name: 'North plant' },
      { id: south, name: 'South plant' },
    ]);
    expect((await lots(token).expect(403)).body.code).toBe('workspace-choice-required');
    await expect(socketWith(token).connected).rejects.toThrow('workspace-choice-required');
    expect((await session(token).expect(200)).body.workspaceId).toBeNull();

    const picked = await switchTo(token, south).expect(200);
    expect(picked.body).toMatchObject({ workspaceId: south, roles: ['planner'] });
    await lots(cookieOf(picked)!).expect(200);
    await lots(token).expect(401);

    const single = await person([north]);
    expect((await signIn(single.username, CHOSEN)).body.workspaceId).toBe(north);
  });

  it('lists only workspaces that still serve requests', async () => {
    const open = await named('Open plant');
    const closed = await named('Closed plant');
    const { username } = await person([open, closed]);
    await retireWorkspace(appPool, closed, open);
    const { token, body } = await signIn(username, CHOSEN);
    // The one workspace left serving goes straight in: no picker with one entry (#199).
    expect(body).toMatchObject({ workspaceId: open, workspaces: [{ id: open, name: 'Open plant' }] });
    expect((await switchTo(token, closed).expect(409)).body.code).toBe('workspace-retired');
    // Refused before anything changed: the session stays where it was.
    expect((await session(token).expect(200)).body.workspaceId).toBe(open);
  });
});

describe('switching workspace', () => {
  it('replaces the session with a new one in the other workspace, without the password', async () => {
    const east = await named('East plant');
    const west = await named('West plant');
    const { username } = await person([east, west]);
    const first = await signIn(username, CHOSEN);
    const inEast = cookieOf(await switchTo(first.token, east).expect(200))!;
    const browser = socketWith(inEast);
    await browser.connected;
    const switched = await switchTo(inEast, west).expect(200);
    expect(switched.body).toMatchObject({ workspaceId: west, roles: ['planner'] });
    expect(await browser.disconnected).toBe('io server disconnect');
    await lots(inEast).expect(401);
    await lots(cookieOf(switched)!).expect(200);
  });

  it("refuses a workspace the account isn't a member of, keeping the session", async () => {
    const mine = await named('Mine plant');
    const theirs = await named('Theirs plant');
    const { username } = await person([mine]);
    const { token } = await signIn(username, CHOSEN);
    expect((await switchTo(token, theirs).expect(403)).body.code).toBe('not-a-member');
    expect((await switchTo(token, randomUUID()).expect(403)).body.code).toBe('not-a-member');
    await lots(token).expect(200);
  });

  it('is refused on an invalid session: none, revoked, expired, idle, or a demo one', async () => {
    const workspace = await named('Invalid plant');
    const { username } = await person([workspace]);
    expect((await switchTo(undefined, workspace).expect(401)).body.code).toBe('session-required');

    const revoked = (await signIn(username, CHOSEN)).token;
    await withCookie(http().post('/api/v1/session/sign-out'), revoked).expect(204);
    expect((await switchTo(revoked, workspace).expect(401)).body.code).toBe('session-required');

    const expired = (await signIn(username, CHOSEN)).token;
    await psql(db, `UPDATE auth.session SET created_at = now() - interval '13 hours' WHERE token_hash = decode('${hashOf(expired)}', 'hex')`);
    expect((await switchTo(expired, workspace).expect(401)).body.code).toBe('session-required');

    const idle = (await signIn(username, CHOSEN)).token; // a shared device, by default
    await psql(db, `UPDATE auth.session SET last_used_at = now() - interval '16 minutes' WHERE token_hash = decode('${hashOf(idle)}', 'hex')`);
    expect((await switchTo(idle, workspace).expect(401)).body.code).toBe('session-required');

    const demo = await openSession(authPool, { workspaceId: workspace, sharedDevice: false });
    expect((await switchTo(demo, workspace).expect(401)).body.code).toBe('session-required');
    expect((await switchTo('B'.repeat(43), workspace).expect(401)).body.code).toBe('session-required');
  });
});
