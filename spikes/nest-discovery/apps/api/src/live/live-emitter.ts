import { Emitter } from '@socket.io/postgres-emitter';
import { roomOf, topicOfEventType, type LiveEvent } from '@spike/contracts';
import type { ConfirmedEmitterPool, OutboxRow } from '@spike/platform';

/** Attachments over 8 kB go here; the adapter on `api` reads them from the same table. */
export const ATTACHMENTS_TABLE = 'platform.socket_io_attachments';

export function toLiveEvent(row: OutboxRow): LiveEvent | undefined {
  const topic = topicOfEventType[row.type];
  return topic && { topic, seq: Number(row.publication_seq), type: row.type, payload: row.payload };
}

/** Emits an outbox row to its workspace-and-topic room through the Socket.IO postgres emitter. */
export function createLiveEmitter(pool: ConfirmedEmitterPool) {
  const emitter = new Emitter(pool as never, '/', { tableName: ATTACHMENTS_TABLE });
  return (row: OutboxRow) => {
    const event = toLiveEvent(row);
    if (event) emitter.to(roomOf(row.workspace_id, event.topic)).emit('event', event);
  };
}
