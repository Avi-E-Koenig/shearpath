import type { LiveEnvelope } from '@shearpath/contracts';
import { z } from 'zod';
import type { Database } from './database.ts';
import { sql } from './sql.ts';
import type { WorkspaceTx } from './workspace.ts';

// Live delivery (ADR 0013): a consumer in `events` sends every numbered outbox event, in
// publication order, to Socket.IO rooms on every `api` replica. It speaks the broadcast message of
// @socket.io/postgres-adapter (0.5) itself, with pg_notify inside the transaction that advances
// its checkpoint: PostgreSQL delivers the notifications only when that transaction commits, in the
// order they were sent, so an event is sent exactly when its checkpoint moves past it. A crash
// before the commit sends nothing and leaves the checkpoint, so the event goes out on the next
// pass. Clients still drop duplicates and replay what they missed: a NOTIFY reaches only the
// replicas listening at that moment. The api's gateway reads that replay here too (readReplay).

/** The live-delivery consumer's checkpoint row (db/migrations, platform.consumer_checkpoint). */
export const LIVE_DELIVERY = 'live-delivery';

/** The Socket.IO event name every envelope is sent as. */
export const LIVE_EVENT = 'live';

/** A workspace's room for a topic: only sockets of that workspace join it (ADR 0015). */
export const liveRoom = (workspaceId: string, topic: string) => `${workspaceId}:${topic}`;

/** The room of every socket on one session, on any api replica: revoking the session empties it (ADR 0022). */
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** The adapter's sender id for messages from outside the cluster, so they don't count as a server. */
const EMITTER_UID = 'emitter';
/** socket.io-adapter's MessageType.BROADCAST and DISCONNECT_SOCKETS; socket.io-parser's PacketType.EVENT. */
const BROADCAST = 3;
const DISCONNECT_SOCKETS = 6;
const EVENT_PACKET = 2;
/**
 * PostgreSQL refuses a NOTIFY payload of 8000 bytes or more. The adapter moves larger messages to
 * an attachments table; ours fail loudly instead, and delivery stops until it is dealt with (ADR 0013).
 */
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
  if (Buffer.byteLength(payload) >= NOTIFY_LIMIT_BYTES) {
    throw new TooLargeToSend(envelope.seq, envelope.type, Buffer.byteLength(payload));
  }
  return { channel: `socket.io#${nsp}`, payload };
}

/**
 * The adapter's NOTIFY that disconnects every socket in one room of the default namespace, on
 * every api replica listening: what `server.in(room).disconnectSockets(true)` sends, for a sender
 * outside the api (a host command). Sent inside a transaction, it goes out only if that commits.
 * A test against the real adapter (apps/api/test/integration/live-delivery.test.ts) fails if this
 * drifts from it.
 */
export function adapterDisconnect(room: string, nsp = '/'): { channel: string; payload: string } {
  const message = { uid: EMITTER_UID, nsp, type: DISCONNECT_SOCKETS, data: { opts: { rooms: [room], except: [], flags: {} }, close: true } };
  return { channel: `socket.io#${nsp}`, payload: JSON.stringify(message) };
}

const Checkpoint = z.object({ seq: z.coerce.number().int().nonnegative() });
const Row = z.object({
  workspace_id: z.uuid(),
  seq: z.coerce.number().int().positive(),
  type: z.string(),
  schema_version: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
  topics: z.array(z.string().min(1)),
});

export interface DeliveryOptions {
  readonly batchSize: number;
  readonly consumer?: string;
}

/**
 * One delivery pass as shearpath_events: locks the checkpoint (one sender at a time), sends every
 * numbered event after it, up to a batch, to each of its stored topics' rooms, and advances it.
 * Returns how many events it sent. An event too large to send stops the pass after the ones
 * before it are committed, and throws TooLargeToSend on every pass until the checkpoint is moved
 * onto it by hand (docs/runbooks/live-delivery.md).
 */
export function deliverLive(db: Database, options: DeliveryOptions): Promise<number> {
  const consumer = options.consumer ?? LIVE_DELIVERY;
  return db.transaction('read committed', async (tx) => {
    const [row] = await tx.query(sql`
      select publication_seq as seq from platform.consumer_checkpoint where consumer = ${consumer} for update
    `);
    if (!row) throw new Error(`no checkpoint for consumer ${consumer}`);
    const checkpoint = Checkpoint.parse(row);
    const rows = z.array(Row).parse(
      await tx.query(sql`
        select workspace_id, publication_seq as seq, type, schema_version, payload, topics
        from platform.outbox_event
        where publication_seq > ${checkpoint.seq}
        order by publication_seq
        limit ${options.batchSize}
      `),
    );
    let last = checkpoint.seq;
    let sent = 0;
    let tooLarge: TooLargeToSend | undefined;
    for (const event of rows) {
      const notifications = [];
      try {
        for (const topic of event.topics) {
          const envelope: LiveEnvelope = { topic, seq: event.seq, type: event.type, version: event.schema_version, payload: event.payload };
          notifications.push(adapterBroadcast(liveRoom(event.workspace_id, topic), envelope));
        }
      } catch (error) {
        if (!(error instanceof TooLargeToSend)) throw error;
        // Stop here, but send the events before it: the checkpoint rests just before it.
        tooLarge = error;
        break;
      }
      for (const { channel, payload } of notifications) await tx.query(sql`select pg_notify(${channel}, ${payload})`);
      last = event.seq;
      sent += 1;
    }
    if (sent > 0) {
      await tx.query(sql`update platform.consumer_checkpoint set publication_seq = ${last} where consumer = ${consumer}`);
    }
    return { sent, tooLarge };
  }).then(({ sent, tooLarge }) => {
    if (tooLarge) throw tooLarge;
    return sent;
  });
}

/** An event whose message is too large for one NOTIFY: delivery stops at it (ADR 0013). */
export class TooLargeToSend extends Error {
  readonly seq: number;
  constructor(seq: number, type: string, bytes: number) {
    super(`event ${seq} (${type}) is too large to send live: ${bytes} bytes`);
    this.name = 'TooLargeToSend';
    this.seq = seq;
  }
}

/**
 * The replay for one subscribe, in the subscriber's workspace (ADR 0013), as shearpath_app: the
 * boundary, the highest publication_seq right now, then the topic's events after the cursor up to
 * it, at most `limit`; with no cursor, only the boundary. The caller must already have joined the room, so anything numbered after
 * the boundary reaches the client live. `complete` is false when there were more than `limit`, or
 * when the cursor is above the boundary (a cursor from before a reset, or from another workspace),
 * which no replay can mend: the client re-queries instead. Row-level security keeps both to the
 * workspace.
 */
export async function readReplay(
  tx: WorkspaceTx,
  request: { topic: string; cursor?: number; limit: number },
): Promise<{ boundary: number; events: LiveEnvelope[]; complete: boolean }> {
  const [row] = await tx.query(sql`select coalesce(max(publication_seq), 0) as seq from platform.outbox_event`);
  const boundary = Checkpoint.parse(row).seq;
  const { cursor } = request;
  if (cursor === undefined || cursor > boundary) return { boundary, events: [], complete: false };
  const rows = z.array(Row).parse(
    await tx.query(sql`
      select workspace_id, publication_seq as seq, type, schema_version, payload, topics
      from platform.outbox_event
      where topics @> array[${request.topic}]::text[]
        and publication_seq > ${cursor} and publication_seq <= ${boundary}
      order by publication_seq
      limit ${request.limit + 1}
    `),
  );
  const events = rows
    .slice(0, request.limit)
    .map((event) => ({ topic: request.topic, seq: event.seq, type: event.type, version: event.schema_version, payload: event.payload }));
  return { boundary, events, complete: rows.length <= request.limit };
}
