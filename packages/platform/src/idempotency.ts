import { createHash } from 'node:crypto';
import { DomainRefusal, type Refusal } from './refusal.ts';
import { json, sql } from './sql.ts';
import type { WorkspaceTx } from './workspace.ts';

/** Where a command was sent: its key, the method, and the route template with its target ids. */
export interface CommandTarget {
  readonly key: string;
  readonly method: string;
  readonly route: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** What a command produced: its response, or a domain refusal. Both are stored under the key. */
export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: Refusal };

/** The same key arrived with a different request: answered with 422 (ADR 0012). */
export class IdempotencyKeyReused extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`Idempotency-Key ${key} was already used for a different request`);
    this.name = 'IdempotencyKeyReused';
    this.key = key;
  }
}

/** Key order doesn't change the hash, so two clients serializing differently still match. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** The method, the route template with its target ids, and the parsed command (architecture.md §6). */
function hashRequest({ method, route, params }: CommandTarget, command: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical([method, route, params, command]))).digest('hex');
}

/**
 * Runs `work` once per key, inside the caller's unit of work, so the key's row commits with the
 * command's own effects (D9). A domain refusal is stored too (D10): `work` runs in a savepoint,
 * which a refusal rolls back, so the key is all a refusal records. A racing duplicate conflicts on
 * the key's row; SERIALIZABLE reports that as 40001, the unit of work retries, and the retry
 * finds the stored outcome.
 */
export async function idempotent<C, T>(
  tx: WorkspaceTx,
  target: CommandTarget,
  command: C,
  work: (tx: WorkspaceTx, command: C) => Promise<T>,
): Promise<Outcome<T>> {
  // The parsed command, so a field the schema drops or a different key order is the same request.
  const requestHash = hashRequest(target, command);
  const [stored] = await tx.query<{ request_hash: string; outcome: 'done' | 'refused'; response: unknown }>(sql`
    select request_hash, outcome, response from platform.idempotency_key where key = ${target.key}
  `);
  if (stored) {
    if (stored.request_hash !== requestHash) throw new IdempotencyKeyReused(target.key);
    return stored.outcome === 'done'
      ? { ok: true, value: stored.response as T }
      : { ok: false, refusal: stored.response as Refusal };
  }

  let outcome: Outcome<T>;
  try {
    const value = await tx.savepoint(() => work(tx, command));
    outcome = { ok: true, value };
  } catch (error) {
    if (!(error instanceof DomainRefusal)) throw error;
    outcome = { ok: false, refusal: error.refusal };
  }
  const response = outcome.ok ? outcome.value : outcome.refusal;
  await tx.query(sql`
    insert into platform.idempotency_key (key, request_hash, outcome, response)
    values (${target.key}, ${requestHash}, ${outcome.ok ? 'done' : 'refused'}, ${json(response)}::jsonb)
  `);
  return outcome;
}
