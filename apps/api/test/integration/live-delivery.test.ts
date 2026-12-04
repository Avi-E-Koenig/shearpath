import { createAdapter } from '@socket.io/postgres-adapter';
import { databaseConfig, scratchDatabases } from '@shearpath/db';
import { event, LiveEnvelope } from '@shearpath/contracts';
import {
  adapterBroadcast,
  adapterDisconnect,
  type Database,
  deliverLive,
  inUnitOfWork,
  LIVE_EVENT,
  liveRoom,
  numberOutbox,
  recordEvent,
  sql,
  type Transaction,
  type TransactionMode,
  type WorkspaceId,
} from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { Server } from 'socket.io';
import { io as connectClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Live delivery against the real adapter (ADR 0013): events numbers and sends the outbox's events
// with its own pg_notify, and a Socket.IO server on @socket.io/postgres-adapter 0.5 delivers them
// to the sockets in each workspace-and-topic room. If adapterBroadcast drifts from the adapter's
// message format, nothing arrives and these tests fail.

const scratch = scratchDatabases();
let app: Database;
let events: Database;
let adapterPool: pg.Pool;
let server: Server;
let url: string;
let workspace: WorkspaceId;
let other: WorkspaceId;
const sockets: Socket[] = [];

beforeAll(async () => {
  const db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
  events = await scratch.pool(db, 'shearpath_events');
  workspace = await scratch.workspace(db);
  other = await scratch.workspace(db);
  // The api's side, as 5b will run it: the adapter on its own pool, as shearpath_app.
  adapterPool = new pg.Pool(await databaseConfig(db, 'shearpath_app'));
  adapterPool.on('error', () => undefined);
  server = new Server({ transports: ['websocket'], adapter: createAdapter(adapterPool, { errorHandler: () => undefined }) });
  // Test-only joins: the gateway (5b) checks the session and role before joining.
  server.on('connection', (socket) => {
    const rooms = socket.handshake.query.rooms;
    if (typeof rooms === 'string') void socket.join(rooms.split(' '));
  });
  server.listen(0);
  url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await adapterPool.end();
  await scratch.cleanUp();
});

/** A browser stand-in in the given rooms, collecting every envelope it receives. */
async function listen(rooms: string[]) {
  // The join and the adapter's LISTEN are asynchronous: a probe room is joined too, and probed
  // until a NOTIFY gets through.
  const probe = `probe:${randomUUID()}`;
  const received: LiveEnvelope[] = [];
  let probed = false;
  const socket = connectClient(url, { transports: ['websocket'], query: { rooms: [...rooms, probe].join(' ') } });
  sockets.push(socket);
  socket.on(LIVE_EVENT, (envelope: unknown) => {
    const parsed = LiveEnvelope.parse(envelope);
    if (parsed.topic === probe) probed = true;
    else received.push(parsed);
  });
  await vi.waitFor(
    async () => {
      const { channel, payload } = adapterBroadcast(probe, { topic: probe, seq: 1, type: 'Probe', version: 1, payload: {} });
      await app.query(sql`select pg_notify(${channel}, ${payload})`);
      expect(probed).toBe(true);
    },
    { timeout: 10_000, interval: 200 },
  );
  return received;
}

const record = (inWorkspace: WorkspaceId, ...recorded: ReturnType<typeof event>[]) =>
  inUnitOfWork(app, inWorkspace, async (tx) => {
    for (const each of recorded) await recordEvent(tx, each);
  });

const options = { batchSize: 500 };
const checkpoint = async () =>
  Number((await events.query<{ seq: string }>(sql`select publication_seq as seq from platform.consumer_checkpoint where consumer = 'live-delivery'`))[0]!.seq);

describe('live delivery through the Socket.IO postgres adapter', () => {
  it('disconnects the sockets in a room from outside the api, and no others (#197)', async () => {
    const room = `session:${randomUUID()}`;
    await listen([room]);
    await listen([`session:${randomUUID()}`]);
    const [target, bystander] = sockets.slice(-2) as [Socket, Socket];
    const dropped = new Promise<string>((resolve) => target.once('disconnect', resolve));
    const { channel, payload } = adapterDisconnect(room);
    await app.query(sql`select pg_notify(${channel}, ${payload})`);
    expect(await dropped).toBe('io server disconnect');
    await new Promise((resolve) => setTimeout(resolve, 300)); // a disconnect sent with it would have arrived by now
    expect(bystander.connected).toBe(true);
  });

  it('sends each numbered event, in order, to its topics’ rooms in its own workspace only', async () => {
    const cuttingJobId = randomUUID();
    const stock = await listen([liveRoom(workspace, 'stock')]);
    const job = await listen([liveRoom(workspace, `job:${cuttingJobId}`)]);
    const elsewhere = await listen([liveRoom(other, 'stock')]);

    const reserved = event('StockReserved', 1, { reservationId: randomUUID(), lotId: randomUUID(), cuttingJobId, sheets: 2 });
    const solve = event('SolveRequested', 1, { cuttingJobId, solveJobId: randomUUID() });
    await record(workspace, reserved, solve);
    await numberOutbox(events);
    const before = await checkpoint();
    expect(await deliverLive(events, options)).toBe(2);

    await vi.waitFor(() => expect(job.map((e) => e.type)).toEqual(['StockReserved', 'SolveRequested']));
    await vi.waitFor(() => expect(stock).toEqual([{ topic: 'stock', seq: before + 1, type: 'StockReserved', version: 1, payload: reserved.payload }]));
    expect(job.map((e) => [e.topic, e.seq])).toEqual([
      [`job:${cuttingJobId}`, before + 1],
      [`job:${cuttingJobId}`, before + 2],
    ]);
    expect(await checkpoint()).toBe(before + 2);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(elsewhere).toEqual([]);
    expect(await deliverLive(events, options)).toBe(0);
  });

  it('sends nothing and keeps the checkpoint when a pass fails, then sends it all on the next', async () => {
    const stock = await listen([liveRoom(workspace, 'stock')]);
    const intake = () =>
      event('IntakeRecorded', 1, { lotId: randomUUID(), locationId: randomUUID(), sheets: 5, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });
    await record(workspace, intake(), intake());
    await numberOutbox(events);
    const before = await checkpoint();

    // The sender dies after every pg_notify and the checkpoint update ran, before the commit.
    const crashing = {
      transaction: (mode: TransactionMode, work: (tx: Transaction) => Promise<unknown>) =>
        events.transaction(mode, async (tx) => {
          await work(tx);
          throw new Error('the sender crashed');
        }),
    } as unknown as Database;
    await expect(deliverLive(crashing, options)).rejects.toThrow('the sender crashed');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(stock).toEqual([]);
    expect(await checkpoint()).toBe(before);

    expect(await deliverLive(events, options)).toBe(2);
    await vi.waitFor(() => expect(stock.map((e) => e.seq)).toEqual([before + 1, before + 2]));
  });

  it('stops at an event too large for one NOTIFY, after sending the ones before it, until it is skipped by hand', async () => {
    const orders = await listen([liveRoom(workspace, 'orders')]);
    const before = await checkpoint();
    const rejected = (note: string) => event('OrderRejected', 1, { orderId: randomUUID(), note });
    await record(workspace, rejected('first'), rejected('x'.repeat(9000)), rejected('third'));
    await numberOutbox(events);

    await expect(deliverLive(events, options)).rejects.toThrow(`event ${before + 2} (OrderRejected) is too large to send live`);
    await vi.waitFor(() => expect(orders.map((e) => e.seq)).toEqual([before + 1]));
    expect(await checkpoint()).toBe(before + 1);
    await expect(deliverLive(events, options)).rejects.toThrow(/too large/);

    // docs/runbooks/live-delivery.md: move the checkpoint onto the oversized event.
    await events.query(sql`update platform.consumer_checkpoint set publication_seq = ${before + 2} where consumer = 'live-delivery'`);
    expect(await deliverLive(events, options)).toBe(1);
    await vi.waitFor(() => expect(orders.map((e) => e.seq)).toEqual([before + 1, before + 3]));
  });
});
