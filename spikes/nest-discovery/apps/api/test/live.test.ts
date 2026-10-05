import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LiveClient } from '@spike/live-client';
import { ConfirmedEmitterPool, connect, deliverBatch, numberOutbox, type Sql } from '@spike/platform';
import { loadConfig } from '../src/config.ts';
import { EventsModule } from '../src/events/events.module.ts';
import { createLiveEmitter } from '../src/live/live-emitter.ts';
import { postReservation, seedSheet, until, useApp } from './harness.ts';

// nginx (docker compose) proxies localhost:8418 to the app this file serves on API_PORT.
const API_PORT = 3100;
const THROUGH_NGINX = 'http://localhost:8418';

describe('live updates through nginx', () => {
  const ctx = useApp({ listenOn: API_PORT });
  let events: Sql;
  let pool: ConfirmedEmitterPool;
  let emit: ReturnType<typeof createLiveEmitter>;
  let clients: LiveClient[] = [];
  let worker: INestApplicationContext | undefined;

  beforeAll(() => {
    events = connect(loadConfig().EVENTS_DATABASE_URL);
    pool = new ConfirmedEmitterPool(events);
    emit = createLiveEmitter(pool);
  });
  afterEach(async () => {
    for (const client of clients) client.close();
    clients = [];
    await worker?.close();
    worker = undefined;
  });
  afterAll(async () => {
    await pool.release();
    await events.end();
  });

  const client = (workspaceId: string) => {
    const c = new LiveClient(THROUGH_NGINX, workspaceId);
    clients.push(c);
    return c;
  };

  /** A consumer of our own, starting at the current end, so other test files' workers can't interfere. */
  async function ownConsumer() {
    const consumer = `test-${randomUUID()}`;
    await numberOutbox(events);
    await ctx.admin`
      insert into platform.consumer_checkpoint (consumer, publication_seq)
      select ${consumer}, coalesce(max(publication_seq), 0) from platform.outbox_event
    `;
    return consumer;
  }

  /** Numbers, then delivers until our consumer has caught up. */
  async function publish(consumer: string, hooks: { afterEmit?: () => void } = {}) {
    await numberOutbox(events);
    while ((await deliverBatch(events, pool, emit, { consumer, ...hooks })) > 0);
  }

  async function reserve(workspaceId: string, sheetId: string) {
    const res = await postReservation(ctx.app, { workspaceId }, { sheetId, quantity: 1 }).expect(201);
    return res.body.id as string;
  }

  it('delivers a reservation to a client connected through nginx, WebSocket only', async () => {
    worker = await (await Test.createTestingModule({ imports: [EventsModule] }).compile()).init();
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const c = client(workspaceId);
    const stock = await c.subscribe('stock');

    const id = await reserve(workspaceId, sheetId);

    const applied = await until(() => stock.applied, (a) => a.length > 0);
    expect(applied.map((e) => [e.type, e.payload.id])).toEqual([['ReservationMade', id]]);
    expect(c.socket.io.engine.transport.name).toBe('websocket');
  });

  it('replays what a reconnecting client missed, with no gap and no duplicate applied', async () => {
    const consumer = await ownConsumer();
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const c = client(workspaceId);
    const stock = await c.subscribe('stock');

    const first = await reserve(workspaceId, sheetId);
    await publish(consumer);
    await until(() => stock.applied, (a) => a.length === 1);

    // Drop the connection the way a network failure would. The client reconnects by itself, but
    // only after the missed events were emitted to nobody, so only the replay can bring them back.
    c.socket.io.reconnectionDelay(1_500).reconnectionDelayMax(1_500);
    c.socket.io.engine.close();
    await until(() => c.socket.connected, (up) => !up);
    const missed = [await reserve(workspaceId, sheetId), await reserve(workspaceId, sheetId)];
    await publish(consumer);
    expect(c.socket.connected).toBe(false);

    const applied = await until(() => stock.applied, (a) => a.length === 3);
    expect(applied.map((e) => e.payload.id)).toEqual([first, ...missed]);
    expect(stock.replayed).toBe(2);
    const seqs = applied.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('drops an event emitted again after a crash before the checkpoint commits', async () => {
    const consumer = await ownConsumer();
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const stock = await client(workspaceId).subscribe('stock');
    const id = await reserve(workspaceId, sheetId);

    await expect(
      publish(consumer, {
        afterEmit: () => {
          throw new Error('crash after the emit, before the checkpoint');
        },
      }),
    ).rejects.toThrow('crash');
    await until(() => stock.applied, (a) => a.length === 1);

    await publish(consumer); // the restarted sender emits it again
    await until(() => stock.duplicatesDropped, (n) => n > 0);
    expect(stock.applied.map((e) => e.payload.id)).toEqual([id]);
  });

  it("sends nothing to a client in another workspace's room", async () => {
    const consumer = await ownConsumer();
    const [a, b] = [randomUUID(), randomUUID()];
    const sheetId = await seedSheet(ctx.admin, a, 'steel 2mm', 5);
    const stockA = await client(a).subscribe('stock');
    const stockB = await client(b).subscribe('stock');

    await reserve(a, sheetId);
    await publish(consumer);

    await until(() => stockA.applied, (e) => e.length === 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(stockB.applied).toEqual([]);
  });

  it('refuses a connection without a valid workspace', async () => {
    const c = client('not-a-uuid');
    await until(() => c.socket.connected, (up) => !up, 1_000);
    await expect(c.socket.timeout(500).emitWithAck('subscribe', { topic: 'stock', cursor: 0 })).rejects.toThrow();
  });
});
