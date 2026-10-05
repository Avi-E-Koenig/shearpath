import type postgres from 'postgres';
import type { Sql } from './db.ts';

/** The subset of a pg Pool that @socket.io/postgres-emitter calls. */
interface EmitterPool {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * A pool for @socket.io/postgres-emitter that can say whether its emits went out. The emitter's
 * `emit()` neither returns nor reports the NOTIFY it sends, and it swallows errors, so the
 * checkpoint couldn't otherwise wait for success (ADR 0013). Every query runs on one reserved
 * connection, so NOTIFYs leave in emit order; `flush()` throws if any of them failed.
 */
export class ConfirmedEmitterPool implements EmitterPool {
  private pending: Promise<unknown>[] = [];
  private readonly connection: Promise<postgres.ReservedSql>;

  constructor(sql: Sql) {
    this.connection = sql.reserve();
  }

  query(text: string, params: unknown[] = []) {
    const run = this.connection.then((c) => c.unsafe(text, params as never[]));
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

export interface OutboxRow {
  id: string;
  workspace_id: string;
  type: string;
  payload: Record<string, unknown>;
  publication_seq: string;
}

export interface LiveDeliveryHooks {
  /** Test seam: runs after the emits succeeded and before the checkpoint commits. */
  afterEmit?: () => void | Promise<void>;
}

/**
 * The live-delivery consumer (ADR 0013): emits each numbered event after its checkpoint, in
 * publication order, then advances the checkpoint. The checkpoint row's lock keeps one sender per
 * consumer. A crash between emit and commit means the events go out again; clients drop them.
 */
export async function deliverBatch(
  sql: Sql,
  pool: ConfirmedEmitterPool,
  emit: (event: OutboxRow) => void,
  { consumer = 'live-delivery', batchSize = 100, afterEmit }: LiveDeliveryHooks & { consumer?: string; batchSize?: number } = {},
): Promise<number> {
  return sql.begin(async (tx) => {
    const [checkpoint] = await tx<{ seq: string }[]>`
      select publication_seq as seq from platform.consumer_checkpoint where consumer = ${consumer} for update
    `;
    if (!checkpoint) throw new Error(`no checkpoint row for consumer ${consumer}`);
    const events = await tx<OutboxRow[]>`
      select id, workspace_id, type, payload, publication_seq
      from platform.outbox_event
      where publication_seq > ${checkpoint.seq}
      order by publication_seq
      limit ${batchSize}
    `;
    if (events.length === 0) return 0;
    for (const event of events) emit(event);
    await pool.flush();
    await afterEmit?.();
    await tx`
      update platform.consumer_checkpoint set publication_seq = ${events.at(-1)!.publication_seq}
      where consumer = ${consumer}
    `;
    return events.length;
  }) as Promise<number>;
}
