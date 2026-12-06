import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { scratchDatabases } from '@shearpath/db';
import { event, LiveEnvelope, MAX_REPLAY, type SubscribeReply, type SubscribeRequest } from '@shearpath/contracts';
import { createAccount, openSession } from '@shearpath/auth';
import { type Database, deliverLive, inUnitOfWork, numberOutbox, recordEvent, retireWorkspace, sql, type WorkspaceId } from '@shearpath/platform';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { LiveLink } from '../../src/live/live-link.ts';
import { SESSION_COOKIE } from '../../src/http/workspace.ts';

// The live-update gateway (ADR 0013) in the api as served, against a scratch database: the
// connection middleware's workspace, the role check, join → boundary → replay, and what happens
// when the replica loses its adapter connection. Events come from `events`' sender, as in the
// stack.

const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let authPool: Database;
let events: Database;
let admin: Database;
let url: string;
let workspace: WorkspaceId;
let other: WorkspaceId;
/** A demo visitor's session token in `workspace`. */
let visitor: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  db = await scratch.migrated();
  appPool = await scratch.pool(db, 'shearpath_app');

  authPool = await scratch.pool(db, 'shearpath_auth');
  events = await scratch.pool(db, 'shearpath_events');
  admin = await scratch.pool(db, 'postgres');
  workspace = await scratch.workspace(db);
  other = await scratch.workspace(db);
  visitor = await sessionIn(workspace);
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DATABASE).useValue(appPool).overrideProvider(AUTH_DATABASE).useValue(authPool).compile();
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
});

/** A demo visitor's session in a workspace: its token. */
const sessionIn = (inWorkspace: WorkspaceId) => openSession(authPool, { workspaceId: inWorkspace, sharedDevice: false });

/** A browser stand-in with a session cookie (its token), collecting live envelopes. */
function browser(token: string | null = visitor, origin?: string) {
  const socket = connectClient(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: {
      ...(token !== null && { cookie: `${SESSION_COOKIE}=${token}` }),
      ...(origin !== undefined && { origin }),
    },
  });
  sockets.push(socket);
  const live: LiveEnvelope[] = [];
  socket.on('live', (envelope: unknown) => live.push(LiveEnvelope.parse(envelope)));
  const connected = new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const subscribe = (request: SubscribeRequest) => socket.timeout(10_000).emitWithAck('subscribe', request) as Promise<SubscribeReply>;
  return { socket, live, connected, subscribe };
}

const intake = () =>
  event('IntakeRecorded', 1, { lotId: randomUUID(), locationId: randomUUID(), sheets: 5, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });
const record = (inWorkspace: WorkspaceId, count = 1) =>
  inUnitOfWork(appPool, inWorkspace, async (tx) => {
    for (let i = 0; i < count; i++) await recordEvent(tx, intake());
  });
/** What `events` does: number, then send. */
const publish = async () => {
  await numberOutbox(events, 5000);
  while ((await deliverLive(events, { batchSize: 500 })) > 0);
};
const highest = async () =>
  Number((await admin.query<{ seq: string }>(sql`select coalesce(max(publication_seq), 0) as seq from platform.outbox_event`))[0]!.seq);

describe('connecting (ADR 0013, ADR 0015)', () => {
  it('refuses a socket without a session cookie, or with a forged one', async () => {
    await expect(browser(null).connected).rejects.toThrow('workspace-required');
    await expect(browser('A'.repeat(43)).connected).rejects.toThrow('workspace-required');
  });

  it('refuses a socket whose session is expired or revoked', async () => {
    for (const change of ["created_at = now() - interval '12 hours 1 second'", 'revoked_at = now()']) {
      const token = await sessionIn(workspace);
      const hash = createHash('sha256').update(token).digest('hex');
      await admin.query({ text: `update auth.session set ${change} where token_hash = decode($1, 'hex')`, values: [hash] });
      await expect(browser(token).connected).rejects.toThrow('workspace-required');
    }
  });

  it("refuses a handshake from another site's page, and accepts one from the app's own origin", async () => {
    await expect(browser(visitor, 'http://other.example').connected).rejects.toThrow();
    await expect(browser(visitor, 'null').connected).rejects.toThrow();
    await expect(browser(visitor, new URL(url).origin).connected).resolves.toBeUndefined();
  });

  it('refuses a malformed session cookie as missing', async () => {
    await expect(browser('%E0%A4%A').connected).rejects.toThrow('workspace-required');
  });

  it('refuses a socket in a retired workspace', async () => {
    const retired = await scratch.workspace(db);
    const token = await sessionIn(retired);
    await admin.query(sql`update platform.workspace set retired_at = now() where id = ${retired}`);
    await expect(browser(token).connected).rejects.toThrow('workspace-retired');
  });

  it("listens on a pool of its own, holding none of the connections REST and replays share", () => {
    expect(app.get(LiveLink).listening).toBe(true);
    expect(appPool.pool.totalCount - appPool.pool.idleCount).toBe(0);
  });

  it('accepts a socket in an active workspace', async () => {
    await expect(browser().connected).resolves.toBeUndefined();
    expect((await request(app.getHttpServer()).get('/api/v1/health')).status).toBe(200);
  });
});

describe('subscribing', () => {
  it('lets a role subscribe only to its topics, and refuses malformed requests', async () => {
    const { connected, subscribe } = browser();
    await connected;
    expect(await subscribe({ topic: 'stock', cursor: 0, role: 'operator' })).toEqual({ outcome: 'forbidden' });
    expect(await subscribe({ topic: 'orders', cursor: 0, role: 'warehouse' })).toEqual({ outcome: 'forbidden' });
    expect(await subscribe({ topic: 'stock', cursor: -1, role: 'planner' } as SubscribeRequest)).toEqual({ outcome: 'invalid' });
    expect(await subscribe({ topic: 'everything', cursor: 0, role: 'supervisor' } as SubscribeRequest)).toEqual({ outcome: 'invalid' });
  });

  it("refuses a topic in a role the session doesn't hold", async () => {
    // A signed-in account's session in a workspace it isn't a member of holds no role (ADR 0022).
    const userId = (await createAccount(authPool, { username: `nobody-${randomUUID().slice(0, 8)}`, displayName: 'No Roles', password: 'correct horse battery', mustChangePassword: false })).accountId;
    const token = await openSession(authPool, { workspaceId: workspace, sharedDevice: false, userId });
    const { connected, subscribe } = browser(token);
    await connected;
    expect(await subscribe({ topic: 'stock', cursor: 0, role: 'warehouse' })).toEqual({ outcome: 'forbidden' });
    expect(await subscribe({ topic: 'workspace', role: 'planner' })).toEqual({ outcome: 'forbidden' });
    // The same subscribes in a demo session, which holds all four.
    const demo = browser();
    await demo.connected;
    expect(await demo.subscribe({ topic: 'workspace', role: 'planner' })).toMatchObject({ outcome: 'requery' });
  });

  it('replays the topic after the cursor up to the boundary, in its workspace only, then delivers live above it', async () => {
    const start = await highest();
    await record(workspace, 2);
    await record(other, 1);
    await publish();
    const { connected, subscribe, live } = browser();
    await connected;

    const reply = await subscribe({ topic: 'stock', cursor: start, role: 'warehouse' });
    expect(reply.outcome).toBe('joined');
    const joined = reply as Extract<SubscribeReply, { outcome: 'joined' }>;
    // The workspace's highest number: the other workspace's later event is invisible to it.
    expect(joined.boundary).toBe(start + 2);
    expect(joined.events.map((e) => [e.topic, e.seq, e.type])).toEqual([
      ['stock', start + 1, 'IntakeRecorded'],
      ['stock', start + 2, 'IntakeRecorded'],
    ]);

    await record(workspace, 1);
    await record(other, 1);
    await publish();
    await vi.waitFor(() => expect(live.map((e) => e.seq)).toEqual([start + 4]));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(live.map((e) => e.seq)).toEqual([start + 4]);
  });

  it('says re-query when the gap is longer than one replay', async () => {
    const start = await highest();
    await record(workspace, MAX_REPLAY + 1);
    await publish();
    const { connected, subscribe } = browser();
    await connected;
    expect(await subscribe({ topic: 'stock', cursor: start, role: 'planner' })).toEqual({ outcome: 'requery', boundary: start + MAX_REPLAY + 1 });
    expect(await subscribe({ topic: 'stock', cursor: start + 1, role: 'planner' })).toMatchObject({ outcome: 'joined' });
  });

  it('says re-query, with no replay, to a client with no cursor yet', async () => {
    const boundary = await highest();
    const { connected, subscribe } = browser();
    await connected;
    expect(await subscribe({ topic: 'stock', role: 'planner' })).toEqual({ outcome: 'requery', boundary });
  });

  it('says re-query when the cursor is above the boundary, as after a reset', async () => {
    const boundary = await highest();
    const { connected, subscribe } = browser();
    await connected;
    expect(await subscribe({ topic: 'stock', cursor: boundary + 50, role: 'planner' })).toEqual({ outcome: 'requery', boundary });
  });

  it('says unavailable when the replay read fails, and leaves the room so no live event lands past the gap', async () => {
    const { connected, subscribe, live } = browser();
    await connected;
    // The subscribe reads twice: the workspace check, then the replay. Only the replay fails.
    const transaction = appPool.transaction.bind(appPool);
    const reads = vi
      .spyOn(appPool, 'transaction')
      .mockImplementationOnce(transaction)
      .mockRejectedValueOnce(new Error('replay read lost'));
    const start = await highest();
    try {
      expect(await subscribe({ topic: 'stock', cursor: start, role: 'planner' })).toEqual({ outcome: 'unavailable' });
      expect(reads).toHaveBeenCalledTimes(2);
    } finally {
      reads.mockRestore();
    }

    // Left the room: an event published now doesn't reach the socket.
    await record(workspace, 1);
    await publish();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(live).toEqual([]);
    // A retry subscribes as usual, and gets the event by replay.
    expect(await subscribe({ topic: 'stock', cursor: start, role: 'planner' })).toMatchObject({ outcome: 'joined', boundary: start + 1 });
  });

  it('gets every event recorded during subscription setup to the client, by replay or live', async () => {
    for (let attempt = 0; attempt < 15; attempt++) {
      const start = await highest();
      const { connected, subscribe, live } = browser();
      await connected;
      // Events numbered and sent while the gateway joins, fixes the boundary and replays: the
      // subscribe starts a little later each attempt, to land at a different point among them.
      const [reply] = await Promise.all([
        new Promise((resolve) => setTimeout(resolve, attempt * 4)).then(() => subscribe({ topic: 'stock', cursor: start, role: 'planner' })),
        (async () => {
          for (let i = 0; i < 6; i++) {
            await record(workspace, 1);
            await publish();
          }
        })(),
      ]);
      expect(reply.outcome).toBe('joined');
      const { boundary, events: replayed } = reply as Extract<SubscribeReply, { outcome: 'joined' }>;
      const end = await highest();
      // What a client applies: the replay, then live events above the boundary.
      await vi.waitFor(() => expect(boundary === end || live.some((e) => e.seq === end)).toBe(true));
      const applied = [...replayed.map((e) => e.seq), ...live.filter((e) => e.seq > boundary).map((e) => e.seq)];
      const expected = (
        await admin.query<{ seq: string }>(sql`
          select publication_seq as seq from platform.outbox_event
          where workspace_id = ${workspace} and publication_seq > ${start} and publication_seq <= ${end}
          order by publication_seq
        `)
      ).map((row) => Number(row.seq));
      expect(applied).toEqual(expected);
    }
  });
});

describe('a demo reset (ADR 0015)', () => {
  it("checks the workspace once for a burst of subscribes, as a role switch sends, and again for a later one", async () => {
    const topics = ['stock', 'orders', 'coordination'] as const;
    const reads = vi.spyOn(appPool, 'transaction');
    const one = browser();
    await one.connected;
    reads.mockClear();
    for (const topic of topics) await one.subscribe({ topic, cursor: 0, role: 'planner' });
    const apart = reads.mock.calls.length;

    const burst = browser();
    await burst.connected;
    reads.mockClear();
    await Promise.all(topics.map((topic) => burst.subscribe({ topic, cursor: 0, role: 'planner' })));
    expect(reads.mock.calls.length).toBe(apart - (topics.length - 1));
    reads.mockRestore();
  });

  it('tells a connected socket its workspace was retired, then drops it and refuses it', async () => {
    const doomed = await scratch.workspace(db);
    const doomedVisitor = await sessionIn(doomed);
    const { connected, subscribe, live, socket } = browser(doomedVisitor);
    await connected;
    expect(await subscribe({ topic: 'workspace', role: 'operator' })).toMatchObject({ outcome: 'requery' });

    expect(await retireWorkspace(appPool, doomed, workspace)).toBe(true);
    await publish();
    await vi.waitFor(() => expect(live.map((e) => [e.topic, e.type, e.payload])).toEqual([['workspace', 'WorkspaceRetired', { replacedBy: workspace }]]));

    // A later subscribe finds the workspace retired: the socket is dropped, and refused on return.
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', (reason) => resolve(reason)));
    void subscribe({ topic: 'stock', role: 'planner' }).catch(() => undefined);
    expect(await disconnected).toBe('io server disconnect');
    await expect(browser(doomedVisitor).connected).rejects.toThrow('workspace-retired');
  });
});

describe('losing the adapter connection (ADR 0013)', () => {
  it('disconnects this replica’s sockets at once, refuses new ones until it listens again, then admits them', async () => {
    const { connected, socket } = browser();
    await connected;
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', (reason) => resolve(reason)));

    await admin.query(sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = ${db} and usename = 'shearpath_app' and query like 'LISTEN%'
    `);
    expect(await disconnected).toBe('io server disconnect');
    await expect(browser().connected).rejects.toThrow('live-unavailable');
    expect((await request(app.getHttpServer()).get('/api/v1/health')).status).toBe(503);

    await vi.waitFor(() => expect(app.get(LiveLink).listening).toBe(true), { timeout: 10_000 });
    await expect(browser().connected).resolves.toBeUndefined();
    expect((await request(app.getHttpServer()).get('/api/v1/health')).status).toBe(200);
  });
});
