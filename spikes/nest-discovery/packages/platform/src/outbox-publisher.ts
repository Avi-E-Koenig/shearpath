import type { Sql } from './db.ts';

/** One outbox publisher at a time, across every events worker (ADR 0006). */
export const OUTBOX_PUBLISHER_LOCK = 0x53_48_50_31; // "SHP1"

export type PublishResult = { skipped: true } | { skipped: false; numbered: number };

/**
 * Gives committed outbox rows their publication_seq, in one transaction that holds the publisher
 * lock. It keeps no id watermark: whatever is committed and unnumbered gets the next numbers, so a
 * row that commits late is numbered later instead of skipped (ADR 0006). If another worker holds
 * the lock, it does nothing.
 */
export async function numberOutbox(sql: Sql, batchSize = 500): Promise<PublishResult> {
  return sql.begin(async (tx) => {
    const [lock] = await tx<{ held: boolean }[]>`select pg_try_advisory_xact_lock(${OUTBOX_PUBLISHER_LOCK}) as held`;
    if (!lock!.held) return { skipped: true } as const;
    const numbered = await tx`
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
    `;
    return { skipped: false, numbered: numbered.length } as const;
  }) as Promise<PublishResult>;
}
