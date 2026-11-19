import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { scratchDatabases } from '@shearpath/db';
import { event, LiveEnvelope, MAX_REPLAY, type SubscribeReply, type SubscribeRequest } from '@shearpath/contracts';
import { type Database, deliverLive, inUnitOfWork, numberOutbox, recordEvent, sql, type WorkspaceId } from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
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
function browser(cookieWorkspace: string | null = workspace) {
  const socket = connectClient(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: cookieWorkspace ? { cookie: `${WORKSPACE_COOKIE}=${cookieWorkspace}` } : {},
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

  it('accepts a socket in an active workspace', async () => {
    await expect(browser().connected).resolves.toBeUndefined();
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

    await vi.waitFor(() => expect(app.get(LiveLink).listening).toBe(true), { timeout: 10_000 });
    await expect(browser().connected).resolves.toBeUndefined();
  });
});
