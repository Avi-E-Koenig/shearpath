import { z } from 'zod';
import type { Database } from './database.ts';
import { sql } from './sql.ts';

// Live delivery (ADR 0013): a consumer in `events` sends every numbered outbox event, in
// publication order, to Socket.IO rooms on every `api` replica. It speaks the broadcast message of
// @socket.io/postgres-adapter (0.5) itself, with pg_notify inside the transaction that advances
// its checkpoint: PostgreSQL delivers the notifications only when that transaction commits, in the
// order they were sent, so an event is sent exactly when its checkpoint moves past it. A crash
// before the commit sends nothing and leaves the checkpoint, so the event goes out on the next
// pass. Clients still drop duplicates and replay what they missed: a NOTIFY reaches only the
// replicas listening at that moment.

/** The live-delivery consumer's checkpoint row (db/migrations, platform.consumer_checkpoint). */
export const LIVE_DELIVERY = 'live-delivery';

/** A numbered event as live delivery reads it. */
export interface NumberedEvent {
  readonly workspaceId: string;
  readonly seq: number;
  readonly type: string;
  readonly schemaVersion: number;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** What the browser receives on the `live` event: `seq` is the publication number (ADR 0013). */
export interface LiveEnvelope {
  readonly topic: string;
  readonly seq: number;
  readonly type: string;
  readonly version: number;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** The Socket.IO event name every envelope is sent as. */
export const LIVE_EVENT = 'live';

/** A workspace's room for a topic: only sockets of that workspace join it (ADR 0015). */
export const liveRoom = (workspaceId: string, topic: string) => `${workspaceId}:${topic}`;

/** The adapter's sender id for messages from outside the cluster, so they don't count as a server. */
const EMITTER_UID = 'emitter';
/** socket.io-adapter's MessageType.BROADCAST; socket.io-parser's PacketType.EVENT. */
const BROADCAST = 3;
const EVENT_PACKET = 2;
/** The adapter moves larger messages to an attachments table; ours fail loudly instead (ADR 0013). */
export const NOTIFY_LIMIT_BYTES = 8000;

/**
 * The adapter's NOTIFY for one broadcast to one room of the default namespace. A test against the
 * real adapter (apps/api/test/integration/live-delivery.test.ts) fails if this drifts from it.
 */
export function adapterBroadcast(room: string, envelope: LiveEnvelope, nsp = '/'): { channel: string; payload: string } {
  const message = {
    uid: EMITTER_UID,
    nsp,
    type: BROADCAST,
    data: {
      packet: { type: EVENT_PACKET, data: [LIVE_EVENT, envelope], nsp },
      opts: { rooms: [room], except: [], flags: {} },
    },
  };
  const payload = JSON.stringify(message);
  if (Buffer.byteLength(payload) > NOTIFY_LIMIT_BYTES) {
    throw new Error(`event ${envelope.seq} (${envelope.type}) is too large to send live: ${Buffer.byteLength(payload)} bytes`);
  }
  return { channel: `socket.io#${nsp}`, payload };
}

const Row = z.object({
  workspace_id: z.uuid(),
  seq: z.coerce.number().int().positive(),
  type: z.string(),
  schema_version: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
});

export interface DeliveryOptions {
  /** The topics an event goes to; none means it isn't sent live. */
  readonly topics: (event: NumberedEvent) => readonly string[];
  readonly batchSize?: number;
  readonly consumer?: string;
}

/**
 * One delivery pass as shearpath_events: locks the checkpoint (one sender at a time), sends every
 * numbered event after it, up to a batch, to each of its topics' rooms, and advances it. Returns
 * how many events it passed.
 */
export function deliverLive(db: Database, options: DeliveryOptions): Promise<number> {
  const consumer = options.consumer ?? LIVE_DELIVERY;
  return db.transaction('read committed', async (tx) => {
    const [checkpoint] = await tx.query<{ seq: string }>(sql`
      select publication_seq as seq from platform.consumer_checkpoint where consumer = ${consumer} for update
    `);
    if (!checkpoint) throw new Error(`no checkpoint for consumer ${consumer}`);
    const rows = await tx.query(sql`
      select workspace_id, publication_seq as seq, type, schema_version, payload
      from platform.outbox_event
      where publication_seq > ${checkpoint.seq}
      order by publication_seq
      limit ${options.batchSize ?? 500}
    `);
    if (rows.length === 0) return 0;
    for (const row of rows) {
      const parsed = Row.parse(row);
      const event: NumberedEvent = {
        workspaceId: parsed.workspace_id,
        seq: parsed.seq,
        type: parsed.type,
        schemaVersion: parsed.schema_version,
        payload: parsed.payload,
      };
      for (const topic of options.topics(event)) {
        const envelope = { topic, seq: event.seq, type: event.type, version: event.schemaVersion, payload: event.payload };
        const { channel, payload } = adapterBroadcast(liveRoom(event.workspaceId, topic), envelope);
        await tx.query(sql`select pg_notify(${channel}, ${payload})`);
      }
    }
    await tx.query(sql`
      update platform.consumer_checkpoint set publication_seq = ${Row.parse(rows.at(-1)).seq} where consumer = ${consumer}
    `);
    return rows.length;
  });
}
