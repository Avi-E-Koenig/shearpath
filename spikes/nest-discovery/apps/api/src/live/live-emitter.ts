import { Emitter } from '@socket.io/postgres-emitter';
import { roomOf } from '@spike/contracts';
import { ConfirmedEmitterPool, type LiveSender, type Sql } from '@spike/platform';
import { toLiveEvent } from './live-event.ts';

/** Where the adapter and emitter would park payloads over 8 kB. */
export const ATTACHMENTS_TABLE = 'platform.socket_io_attachments';

/**
 * Sends numbered events to their workspace-and-topic rooms through @socket.io/postgres-emitter,
 * confirming each NOTIFY. Attachments are switched off: a payload over PostgreSQL's 8 kB NOTIFY
 * limit fails the flush loudly instead of taking the emitter's unconfirmed attachment path.
 */
export function createLiveSender(sql: Sql): LiveSender & { release(): Promise<void> } {
  const pool = new ConfirmedEmitterPool(sql);
  const emitter = new Emitter(pool as never, '/', { tableName: ATTACHMENTS_TABLE, payloadThreshold: Number.POSITIVE_INFINITY });
  return {
    emit(event) {
      const live = toLiveEvent(event);
      if (live) emitter.to(roomOf(event.workspace_id, live.topic)).emit('event', live);
    },
    flush: () => pool.flush(),
    release: () => pool.release(),
  };
}
