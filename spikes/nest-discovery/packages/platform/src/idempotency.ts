import { createHash } from 'node:crypto';
import type { WorkspaceTx } from './workspace.ts';

export interface IdempotentRequest {
  key: string;
  /** Hash of the method, the route with its target ids, and the body. */
  requestHash: string;
}

export class IdempotencyKeyReused extends Error {
  constructor(readonly key: string) {
    super(`Idempotency-Key ${key} was already used for a different request`);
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

export function hashRequest(method: string, route: string, body: unknown): string {
  return createHash('sha256').update(JSON.stringify([method, route, canonical(body)])).digest('hex');
}

/**
 * Runs `work` once per key, inside the caller's unit of work, so the key row commits with the
 * command's own effects. A racing duplicate conflicts on the key's row; SERIALIZABLE turns that
 * into a 40001, the unit of work retries, and the retry finds the stored response.
 */
export async function idempotent<T>(tx: WorkspaceTx, request: IdempotentRequest, work: () => Promise<T>): Promise<T> {
  const [stored] = await tx<{ request_hash: string; response: T }[]>`
    select request_hash, response from platform.idempotency_key where key = ${request.key}
  `;
  if (stored) {
    if (stored.request_hash !== request.requestHash) throw new IdempotencyKeyReused(request.key);
    return stored.response;
  }
  const response = await work();
  await tx`
    insert into platform.idempotency_key (key, request_hash, response)
    values (${request.key}, ${request.requestHash}, ${tx.json(response as never)})
  `;
  return response;
}
