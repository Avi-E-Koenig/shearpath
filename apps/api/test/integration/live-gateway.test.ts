import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { scratchDatabases } from '@shearpath/db';
import { event, LiveEnvelope, MAX_REPLAY, type SubscribeReply, type SubscribeRequest } from '@shearpath/contracts';
import { type Database, deliverLive, inUnitOfWork, numberOutbox, recordEvent, retireWorkspace, sql, type WorkspaceId } from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { DATABASE } from '../../src/database.ts';
import { LiveLink } from '../../src/live/live-link.ts';
import { WORKSPACE_COOKIE } from '../../src/http/workspace.ts';

// The live-update gateway (ADR 0013) in the api as served, against a scratch database: the
// connection middleware's workspace, the role check, join → boundary → replay, and what happens
// when the replica loses its adapter connection. Events come from `events`' sender, as in the
// stack.

const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let events: Database;
let admin: Database;
let url: string;
let workspace: WorkspaceId;
let other: WorkspaceId;
const sockets: Socket[] = [];

beforeAll(async () => {
  db = await scratch.migrated();
  appPool = await scratch.pool(db, 'shearpath_app');
  events = await scratch.pool(db, 'shearpath_events');
  admin = await scratch.pool(db, 'postgres');
  workspace = await scratch.workspace(db);
  other = await scratch.workspace(db);
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DATABASE).useValue(appPool).compile();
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

/** A browser stand-in with the workspace cookie, collecting live envelopes. */
function browser(cookieWorkspace: string | null = workspace, origin?: string) {
  const socket = connectClient(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: {
      ...(cookieWorkspace !== null && { cookie: `${WORKSPACE_COOKIE}=${cookieWorkspace}` }),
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
  it('refuses a socket without a workspace cookie, or with an unknown workspace', async () => {
    await expect(browser(null).connected).rejects.toThrow('workspace-required');
    await expect(browser(randomUUID()).connected).rejects.toThrow('workspace-required');
  });

  it("refuses a handshake from another site's page, and accepts one from the app's own origin", async () => {
    await expect(browser(workspace, 'http://other.example').connected).rejects.toThrow();
    await expect(browser(workspace, 'null').connected).rejects.toThrow();
    await expect(browser(workspace, new URL(url).origin).connected).resolves.toBeUndefined();
  });

  it('refuses a malformed workspace cookie as missing', async () => {
    await expect(browser('%E0%A4%A').connected).rejects.toThrow('workspace-required');
  });

  it('refuses a socket in a retired workspace', async () => {
    const retired = await scratch.workspace(db);
    await admin.query(sql`update platform.workspace set retired_at = now() where id = ${retired}`);
    await expect(browser(retired).connected).rejects.toThrow('workspace-retired');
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
    const { connected, subscribe, live, socket } = browser(doomed);
    await connected;
    expect(await subscribe({ topic: 'workspace', role: 'operator' })).toMatchObject({ outcome: 'requery' });

    expect(await retireWorkspace(appPool, doomed, workspace)).toBe(true);
    await publish();
    await vi.waitFor(() => expect(live.map((e) => [e.topic, e.type, e.payload])).toEqual([['workspace', 'WorkspaceRetired', { replacedBy: workspace }]]));

    // A later subscribe finds the workspace retired: the socket is dropped, and refused on return.
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', (reason) => resolve(reason)));
    void subscribe({ topic: 'stock', role: 'planner' }).catch(() => undefined);
    expect(await disconnected).toBe('io server disconnect');
    await expect(browser(doomed).connected).rejects.toThrow('workspace-retired');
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
