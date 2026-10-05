import type postgres from 'postgres';
import { z } from 'zod';
import type { Sql } from './db.ts';
import type { WorkspaceTx } from './workspace.ts';

/** A numbered outbox event as live delivery and replay read it. publication_seq is int8, so a string. */
export const NumberedEvent = z.object({
  id: z.string(),
  workspace_id: z.uuid(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
  publication_seq: z.string().regex(/^\d+$/),
});
export type NumberedEvent = z.infer<typeof NumberedEvent>;

const Checkpoint = z.object({ seq: z.string() });
const Boundary = z.object({ boundary: z.string() });

/**
 * A pg-style pool for @socket.io/postgres-emitter that can say whether its emits went out. The
 * emitter's `emit()` neither returns nor reports the NOTIFY it sends, and it swallows errors, so
 * the checkpoint couldn't otherwise wait for success (ADR 0013). Every query runs on one reserved
 * connection, so NOTIFYs leave in emit order; `flush()` throws if any of them failed.
 */
export class ConfirmedEmitterPool {
  private pending: Promise<unknown>[] = [];
  private readonly connection: Promise<postgres.ReservedSql>;

  constructor(sql: Sql) {
    this.connection = sql.reserve();
  }

  query(text: string, params: unknown[] = []) {
    const run = this.connection.then((c) => c.unsafe(text, params as postgres.ParameterOrJSON<never>[]));
    this.pending.push(run);
    // The emitter sees success either way; flush() is where a failure surfaces.
    return run.then(
      (rows) => ({ rows: [...rows] }),
      () => ({ rows: [] }),
    );
  }

  async flush(): Promise<void> {
    const pending = this.pending;
    this.pending = [];
    await Promise.all(pending);
  }

  async release(): Promise<void> {
    (await this.connection).release();
  }
}

/** Sends events and confirms they went out. */
export interface LiveSender {
  emit(event: NumberedEvent): void;
  /** Resolves once every emit since the last flush went out; throws if any failed. */
  flush(): Promise<void>;
}

export interface DeliveryOptions {
  consumer?: string;
  batchSize?: number;
  /** Test seam: runs after the emits went out and before the checkpoint commits. */
  afterEmit?: () => void | Promise<void>;
}

export const LIVE_DELIVERY_CONSUMER = 'live-delivery';
export const DELIVERY_BATCH_SIZE = 500;

/**
 * The live-delivery consumer (ADR 0013): emits each numbered event after its checkpoint, in
 * publication order, then advances the checkpoint. The checkpoint row's lock keeps one sender per
 * consumer. A crash between emit and commit means the events go out again; clients drop them.
 */
export async function deliverBatch(
  sql: Sql,
  sender: LiveSender,
  { consumer = LIVE_DELIVERY_CONSUMER, batchSize = DELIVERY_BATCH_SIZE, afterEmit }: DeliveryOptions = {},
): Promise<number> {
  return sql.begin(async (tx) => {
    const [row] = await tx`
      select publication_seq as seq from platform.consumer_checkpoint where consumer = ${consumer} for update
    `;
    if (!row) throw new Error(`no checkpoint row for consumer ${consumer}`);
    const checkpoint = Checkpoint.parse(row);
    const events = z.array(NumberedEvent).parse(
      await tx`
        select id::text, workspace_id, type, payload, publication_seq::text
        from platform.outbox_event
        where publication_seq > ${checkpoint.seq}
        order by publication_seq
        limit ${batchSize}
      `,
    );
    if (events.length === 0) return 0;
    for (const event of events) sender.emit(event);
    await sender.flush();
    await afterEmit?.();
    await tx`
      update platform.consumer_checkpoint set publication_seq = ${events.at(-1)!.publication_seq}
      where consumer = ${consumer}
    `;
    return events.length;
  }) as Promise<number>;
}

/**
 * The replay for one subscribe, in the subscriber's workspace (ADR 0013): the boundary, fixed
 * after the caller has joined the room, then every numbered event of the given types after the
 * cursor up to it. RLS limits both to the workspace.
 */
export async function readReplay(
  tx: WorkspaceTx,
  types: string[],
  cursor: number,
): Promise<{ boundary: string; events: NumberedEvent[] }> {
  const [row] = await tx`select coalesce(max(publication_seq), 0)::text as boundary from platform.outbox_event`;
  const { boundary } = Boundary.parse(row);
  const events = z.array(NumberedEvent).parse(
    await tx`
      select id::text, workspace_id, type, payload, publication_seq::text
      from platform.outbox_event
      where publication_seq > ${cursor} and publication_seq <= ${boundary} and type = any(${types})
      order by publication_seq
    `,
  );
  return { boundary, events };
}
