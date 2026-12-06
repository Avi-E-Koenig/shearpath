import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addMembership, createAccount, openSession } from '@shearpath/auth';
import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, retireWorkspace, type WorkspaceId } from '@shearpath/platform';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { SESSION_COOKIE } from '../../src/http/workspace.ts';
import { LiveLink } from '../../src/live/live-link.ts';
import { LiveGateway } from '../../src/live/live.gateway.ts';

// The api out of demo mode, as prod runs it (ADR 0022, #180): sign-in and sign-out, idle and total
// expiry, a revoked or expired session's socket, a session in another workspace, and prod refusing
// to start in demo mode.

const PASSWORD = 'correct horse battery staple';
const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let authPool: Database;
let url: string;
let workspace: WorkspaceId;
const sockets: Socket[] = [];

beforeAll(async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  // Never during these tests: a socket that goes, goes because of sign-out, or because a test ran the check.
  vi.stubEnv('LIVE_SESSION_CHECK_SECONDS', '3600');
  db = await scratch.migrated();
  appPool = await scratch.pool(db, 'shearpath_app');
  authPool = await scratch.pool(db, 'shearpath_auth');
  workspace = await scratch.workspace(db);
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

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const http = () => request(app.getHttpServer());

/** An account with a membership in a workspace (by default `workspace`): its username. */
async function person(roles: ('planner' | 'warehouse' | 'operator' | 'supervisor')[] = ['planner'], inWorkspace = workspace) {
  const username = `person-${randomUUID().slice(0, 8)}`;
  const { accountId } = await createAccount(authPool, { username, displayName: 'Pat Person', password: PASSWORD, mustChangePassword: false });
  await addMembership(authPool, { accountId, workspaceId: inWorkspace, roles });
  return { username, accountId };
}

/** Signs in and returns the session token the cookie carries. */
async function signedIn(username: string, sharedDevice?: boolean): Promise<string> {
  const response = await http()
    .post('/api/v1/session/sign-in')
    .send({ username, password: PASSWORD, ...(sharedDevice !== undefined && { sharedDevice }) })
    .expect(200);
  const cookie = ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((line) => line.startsWith(`${SESSION_COOKIE}=`));
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  return cookie!.slice(SESSION_COOKIE.length + 1).split(';')[0]!;
}

const lots = (token: string | undefined, role = 'planner') => {
  const call = http().get('/api/v1/inventory/lots').set('Acting-Role', role);
  return token === undefined ? call : call.set('Cookie', `${SESSION_COOKIE}=${token}`);
};

const idleFor = (token: string, minutes: number) =>
  psql(db, `UPDATE auth.session SET last_used_at = now() - interval '${minutes} minutes' WHERE token_hash = decode('${hashOf(token)}', 'hex')`);

/** A browser stand-in's socket with a session cookie: whether it connected, and when it disconnects. */
function socketWith(token: string | undefined) {
  const socket = connectClient(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: token === undefined ? {} : { cookie: `${SESSION_COOKIE}=${token}` },
  });
  sockets.push(socket);
  const connected = new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));
  const subscribe = (role: string) => socket.timeout(10_000).emitWithAck('subscribe', { topic: 'workspace', role }) as Promise<{ outcome: string }>;
  return { socket, connected, disconnected, subscribe };
}

describe('without a session, out of demo mode', () => {
  it('answers REST with 401, GET /session with 401 and no demo session, and refuses the socket', async () => {
    expect((await lots(undefined).expect(401)).body.code).toBe('session-required');
    const session = await http().get('/api/v1/session').expect(401);
    expect(session.body.code).toBe('session-required');
    expect(session.headers['set-cookie']).toBeUndefined();
    // A demo session (no account), left from demo mode, is no way in either.
    const demo = await openSession(authPool, { workspaceId: workspace, sharedDevice: false });
    expect((await lots(demo).expect(401)).body.code).toBe('session-required');
    await http().get('/api/v1/session').set('Cookie', `${SESSION_COOKIE}=${demo}`).expect(401);
    await expect(socketWith(demo).connected).rejects.toThrow('session-required');
    await expect(socketWith(undefined).connected).rejects.toThrow('session-required');
    await expect(socketWith('B'.repeat(43)).connected).rejects.toThrow('session-required');
  });
});

describe('sign-in', () => {
  it("opens a session on a shared device by default, in the account's workspace with its roles only", async () => {
    const { username } = await person(['planner', 'operator']);
    const token = await signedIn(username);
    const session = await http().get('/api/v1/session').set('Cookie', `${SESSION_COOKIE}=${token}`).expect(200);
    expect(session.body).toEqual({ workspaceId: workspace, account: { username, displayName: 'Pat Person' }, roles: ['planner', 'operator'], sharedDevice: true, mustChangePassword: false, workspaces: [{ id: workspace, name: expect.any(String) }] });
    await lots(token, 'planner').expect(200);
    await lots(token, 'operator').expect(200);
    expect((await lots(token, 'warehouse').expect(403)).body.code).toBe('role-not-held');
  });

  it('refuses a wrong password, an unknown username and a disabled account', async () => {
    const { username, accountId } = await person();
    const wrong = await http().post('/api/v1/session/sign-in').send({ username, password: 'wrong horse battery staple' }).expect(401);
    const unknown = await http().post('/api/v1/session/sign-in').send({ username: 'nobody-here', password: PASSWORD }).expect(401);
    expect(wrong.body).toMatchObject({ code: 'sign-in-failed', detail: 'the username or password is wrong' });
    expect(unknown.body).toEqual(wrong.body);
    await psql(db, `UPDATE auth.account SET disabled_at = now() WHERE id = '${accountId}'`);
    expect((await http().post('/api/v1/session/sign-in').send({ username, password: PASSWORD }).expect(403)).body.code).toBe('account-disabled');
    expect((await http().post('/api/v1/session/sign-in').send({ username }).expect(400)).body.code).toBe('validation-failed');
  });

  it('replaces the session the browser held', async () => {
    const { username } = await person();
    const first = await signedIn(username);
    const response = await http().post('/api/v1/session/sign-in').set('Cookie', `${SESSION_COOKIE}=${first}`).send({ username, password: PASSWORD }).expect(200);
    expect(response.headers['set-cookie']?.[0]).not.toContain(first);
    await lots(first).expect(401);
  });

  it("disconnects the replaced session's open socket at once, as sign-out does (#199)", async () => {
    const { username } = await person();
    const first = await signedIn(username);
    const browser = socketWith(first);
    await browser.connected;
    await http().post('/api/v1/session/sign-in').set('Cookie', `${SESSION_COOKIE}=${first}`).send({ username, password: PASSWORD }).expect(200);
    // Through the session's room: the periodic check isn't due for an hour.
    expect(await browser.disconnected).toBe('io server disconnect');
  });

  it('counts only workspaces that still serve requests: a retired one alone is 403 no-workspace, and beside an active one it goes straight in (#199)', async () => {
    const retired = await scratch.workspace(db);
    const { username, accountId } = await person(['planner'], retired);
    await retireWorkspace(appPool, retired, workspace);
    const refused = await http().post('/api/v1/session/sign-in').send({ username, password: PASSWORD }).expect(403);
    expect(refused.body).toMatchObject({ code: 'no-workspace' });
    expect(refused.headers['set-cookie']).toBeUndefined();

    await addMembership(authPool, { accountId, workspaceId: workspace, roles: ['operator'] });
    const signedInto = await http().post('/api/v1/session/sign-in').send({ username, password: PASSWORD }).expect(200);
    expect(signedInto.body).toMatchObject({ workspaceId: workspace, roles: ['operator'], workspaces: [{ id: workspace, name: expect.any(String) }] });
  });

  it("refuses a sign-in from another site's page", async () => {
    const { username } = await person();
    const refused = await http().post('/api/v1/session/sign-in').set('Origin', 'https://elsewhere.example').send({ username, password: PASSWORD }).expect(403);
    expect(refused.body.code).toBe('cross-origin');
  });
});

describe('throttling (#181)', () => {
  const WRONG = 'wrong horse battery staple';
  let next = 0;
  /** A client address of its own, as the proxy forwards it, so tests don't count each other's failures. */
  const client = () => `203.0.113.${++next}`;
  const attempt = (address: string, username: string, password: string) =>
    http().post('/api/v1/session/sign-in').set('X-Forwarded-For', address).send({ username, password });
  /**
   * Asserts a Retry-After is the time left in a `windowSeconds` refusal that began no earlier than
   * `since` (Date.now() before the failure that started it): between the window less the seconds
   * elapsed since, rounded up, and the whole window. Tied to the elapsed time, not to wall time, so
   * a slow runner doesn't fail it (#240).
   */
  const expectTimeLeft = (retryAfter: string | undefined, windowSeconds: number, since: number) => {
    const elapsed = Math.ceil((Date.now() - since) / 1000);
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(windowSeconds - elapsed);
    expect(Number(retryAfter)).toBeLessThanOrEqual(windowSeconds);
  };

  it('answers 429 with Retry-After after 5 failures, even to the right password, and the same for an unknown username', async () => {
    const { username } = await person();
    const ghost = `ghost-${randomUUID().slice(0, 8)}`;
    const address = client();
    let lastFailure = 0;
    for (let i = 0; i < 5; i++) {
      lastFailure = Date.now();
      await attempt(address, username, WRONG).expect(401);
      await attempt(address, ghost, WRONG).expect(401);
    }
    const known = await attempt(address, username, PASSWORD).expect(429);
    const unknown = await attempt(address, ghost, PASSWORD).expect(429);
    expect(known.body).toEqual({ type: '/problems/sign-in-throttled', title: 'sign in throttled', status: 429, code: 'sign-in-throttled', detail: 'too many failed attempts; try again later' });
    expectTimeLeft(known.headers['retry-after'], 60, lastFailure);
    expect(unknown.body).toEqual(known.body);
    expectTimeLeft(unknown.headers['retry-after'], 60, lastFailure);
    expect(known.headers['set-cookie']).toBeUndefined();
  });

  it("counts failures by the client's address as the proxy forwarded it, never a hop the client wrote", async () => {
    const address = client();
    // The client wrote the first hop; nginx appended the address it saw, which is the one trusted.
    await attempt(`10.9.8.7, ${address}`, `ghost-${randomUUID().slice(0, 8)}`, WRONG).expect(401);
    expect((await psql(db, `SELECT host(address) FROM auth.attempt WHERE address IN ('10.9.8.7', '${address}')`)).trim()).toBe(address);
  });

  it('limits an address to 30 failures in 15 minutes, across usernames', async () => {
    const { username } = await person();
    const address = client();
    const firstFailure = Date.now();
    for (let i = 0; i < 30; i++) await attempt(address, `guess-${i}-${randomUUID().slice(0, 8)}`, WRONG).expect(401);
    expectTimeLeft((await attempt(address, username, PASSWORD).expect(429)).headers['retry-after'], 15 * 60, firstFailure);
    await attempt(client(), username, PASSWORD).expect(200);
  });

  it('counts a wrong current password at a password change against the account', async () => {
    const { username } = await person();
    const token = await signedIn(username);
    const change = (currentPassword: string) =>
      http().post('/api/v1/session/password').set('Cookie', `${SESSION_COOKIE}=${token}`).set('X-Forwarded-For', client()).send({ currentPassword, newPassword: 'a brand new passphrase' });
    let lastFailure = 0;
    for (let i = 0; i < 5; i++) {
      lastFailure = Date.now();
      expect((await change(WRONG).expect(403)).body.code).toBe('wrong-password');
    }
    expectTimeLeft((await change(PASSWORD).expect(429)).headers['retry-after'], 60, lastFailure);
    await attempt(client(), username, PASSWORD).expect(429);
  });
});

describe('sign-out', () => {
  it('revokes the session at once and clears the cookie', async () => {
    const { username } = await person();
    const token = await signedIn(username);
    await lots(token).expect(200);
    const out = await http().post('/api/v1/session/sign-out').set('Cookie', `${SESSION_COOKIE}=${token}`).expect(204);
    expect(out.headers['set-cookie']?.[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=;`));
    await lots(token).expect(401);
    await http().get('/api/v1/session').set('Cookie', `${SESSION_COOKIE}=${token}`).expect(401);
    // Without a session, there is nothing to end: still 204.
    await http().post('/api/v1/session/sign-out').expect(204);
  });

  it("disconnects the session's open socket at once", async () => {
    const { username } = await person();
    const token = await signedIn(username);
    const browser = socketWith(token);
    await browser.connected;
    expect((await browser.subscribe('planner')).outcome).toBe('requery');
    expect((await browser.subscribe('warehouse')).outcome).toBe('forbidden');
    await http().post('/api/v1/session/sign-out').set('Cookie', `${SESSION_COOKIE}=${token}`).expect(204);
    // Through the session's room, which reaches every replica: the periodic check isn't due for an hour.
    expect(await browser.disconnected).toBe('io server disconnect');
    await expect(socketWith(token).connected).rejects.toThrow('session-required');
  });
});

describe('expiry', () => {
  it("ends a shared device's session after 15 idle minutes, and a personal device's only after 12 hours", async () => {
    const { username } = await person();
    const shared = await signedIn(username);
    const personal = await signedIn(username, false);
    await idleFor(shared, 14);
    await lots(shared).expect(200); // used again: the idle clock restarts
    await idleFor(shared, 16);
    expect((await lots(shared).expect(401)).body.code).toBe('session-required');
    await idleFor(personal, 11 * 60);
    await lots(personal).expect(200);
    await psql(db, `UPDATE auth.session SET created_at = now() - interval '12 hours 1 minute' WHERE token_hash = decode('${hashOf(personal)}', 'hex')`);
    await lots(personal).expect(401);
  });

  it("disconnects an open socket when its session idles out, and the socket itself doesn't count as use", async () => {
    const { username } = await person();
    const token = await signedIn(username);
    const browser = socketWith(token);
    await browser.connected;
    await app.get(LiveGateway).dropEndedSessions();
    expect(browser.socket.connected).toBe(true);
    await idleFor(token, 16);
    await app.get(LiveGateway).dropEndedSessions();
    expect(await browser.disconnected).toBe('io server disconnect');
  });
});

describe('another workspace', () => {
  it("gives a session in a workspace the account isn't a member of no role there", async () => {
    const other = await scratch.workspace(db);
    const { accountId } = await person(['planner']);
    const token = await openSession(authPool, { workspaceId: other, sharedDevice: false, userId: accountId });
    expect((await lots(token).expect(403)).body.code).toBe('role-not-held');
    const browser = socketWith(token);
    await browser.connected;
    expect((await browser.subscribe('planner')).outcome).toBe('forbidden');
  });

  it("answers a signed-in session whose workspace was retired with 401, never a demo workspace", async () => {
    const gone = await scratch.workspace(db);
    const { username } = await person(['planner'], gone);
    const token = await signedIn(username);
    await retireWorkspace(appPool, gone, workspace);
    expect((await lots(token).expect(409)).body.code).toBe('workspace-retired');
    const session = await http().get('/api/v1/session').set('Cookie', `${SESSION_COOKIE}=${token}`).expect(401);
    expect(session.body.code).toBe('session-required');
    expect(session.headers['set-cookie']).toBeUndefined();
  });
});

describe('prod in demo mode', () => {
  /** Runs the api command as prod with DEMO_MODE as given, against no database: its exit code and output. */
  async function startProd(demoMode: string) {
    const api = fileURLToPath(new URL('../..', import.meta.url));
    const child = spawn(process.execPath, ['--import', '@swc-node/register/esm-register', 'src/main.ts'], {
      cwd: api,
      env: { ...process.env, DEMO_MODE: demoMode, SHEARPATH_ENV: 'prod', PORT: '0', DB_HOST: '127.0.0.1', DB_PORT: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    return { code, output };
  }

  it('refuses to start: the api command exits before it listens', async () => {
    const refused = await startProd('true');
    expect(refused.code).not.toBe(0);
    expect(refused.output).toContain('prod refuses to start with DEMO_MODE on');
    expect(refused.output).not.toContain('Starting Nest application');
    // The control: with demo mode off, the same command gets past its configuration (and then
    // fails only for want of a database).
    const control = await startProd('false');
    expect(control.output).not.toContain('prod refuses to start');
    expect(control.output).toContain('Starting Nest application');
  }, 60_000);
});
