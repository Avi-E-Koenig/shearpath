import { createHash } from 'node:crypto';
import type { WorkspaceTx } from './workspace.ts';

/** Where a command was sent: the method and the route template with its target ids. */
export interface CommandTarget {
  key: string;
  method: string;
  route: string;
  params: Record<string, unknown>;
}

export class IdempotencyKeyReused extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`Idempotency-Key ${key} was already used for a different request`);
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

/** The method, the canonical route with its target ids, and the parsed command (architecture.md). */
function hashRequest({ method, route, params }: CommandTarget, command: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical([method, route, params, command]))).digest('hex');
}

/**
 * Runs `work` once per key, inside the caller's unit of work, so the key row commits with the
 * command's own effects. A racing duplicate conflicts on the key's row; SERIALIZABLE turns that
 * into a 40001, the unit of work retries, and the retry finds the stored response.
 */
export async function idempotent<C, T>(
  tx: WorkspaceTx,
  target: CommandTarget,
  command: C,
  work: (command: C) => Promise<T>,
): Promise<T> {
  // The parsed command, so a field the schema drops or a different key order is the same request.
  const requestHash = hashRequest(target, command);
  const [stored] = await tx<{ request_hash: string; response: T }[]>`
    select request_hash, response from platform.idempotency_key where key = ${target.key}
  `;
  if (stored) {
    if (stored.request_hash !== requestHash) throw new IdempotencyKeyReused(target.key);
    return stored.response;
  }
  const response = await work(command);
  await tx`
    insert into platform.idempotency_key (key, request_hash, response)
    values (${target.key}, ${requestHash}, ${tx.json(response as never)})
  `;
  return response;
}
