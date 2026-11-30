import type { Database } from './database.ts';
import { json, sql } from './sql.ts';
import type { WorkspaceTx } from './workspace.ts';

/** An event as a command records it. Its payload has its own versioned schema in contracts (D8). */
export interface NewEvent {
  readonly type: string;
  readonly schemaVersion: number;
  readonly payload: Readonly<Record<string, unknown>>;
  /** The live topics it goes to (ADR 0013), stored with it for live delivery and replay. */
  readonly topics: readonly string[];
}

/**
 * Writes an event in the command's transaction, so it exists only if the change commits
 * (ADR 0006). workspace_id comes from the transaction's workspace. shearpath_app may insert
 * events but not read them, so nothing is returned.
 */
export async function recordEvent(tx: WorkspaceTx, event: NewEvent): Promise<void> {
  await tx.query(sql`
    insert into platform.outbox_event (type, schema_version, payload, topics)
    values (${event.type}, ${event.schemaVersion}, ${json(event.payload)}::jsonb, ${[...event.topics]}::text[])
  `);
}

/** One outbox publisher at a time, across every events process (ADR 0006). */
export const OUTBOX_PUBLISHER_LOCK = 0x53_48_50_31; // "SHP1"

export type PublishResult = { readonly skipped: true } | { readonly skipped: false; readonly numbered: number };

/**
 * Gives committed outbox rows their publication_seq, in one transaction that holds the publisher
 * lock, as shearpath_events. It keeps no id watermark: whatever is committed and unnumbered gets
 * the next numbers, so a row that commits late is numbered later instead of skipped, and a
 * publisher killed mid-batch leaves its whole batch unnumbered for the next run (ADR 0006). This
 * is publication order, not commit order. If another publisher holds the lock, it does nothing.
 */
export function numberOutbox(db: Database, batchSize = 500): Promise<PublishResult> {
  return db.transaction('read committed', async (tx) => {
    const [lock] = await tx.query<{ held: boolean }>(sql`select pg_try_advisory_xact_lock(${OUTBOX_PUBLISHER_LOCK}) as held`);
    if (!lock!.held) return { skipped: true } as const;
    const numbered = await tx.query(sql`
      with base as (
        select coalesce(max(publication_seq), 0) as seq from platform.outbox_event
      ), pending as (
        select id, row_number() over (order by id) as n
        from platform.outbox_event
        where publication_seq is null
        order by id
        limit ${batchSize}
      )
      update platform.outbox_event e
      set publication_seq = base.seq + pending.n
      from base, pending
      where e.id = pending.id
      returning e.id
    `);
    return { skipped: false, numbered: numbered.length } as const;
  });
}
