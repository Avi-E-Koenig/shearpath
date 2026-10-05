import { setTimeout as sleep } from 'node:timers/promises';
import type { Sql } from './db.ts';
import type { WorkspaceId, WorkspaceTx } from './workspace.ts';

const SERIALIZATION_FAILURE = '40001';

export class SerializationRetriesExhausted extends Error {
  constructor(readonly attempts: number, options: { cause: unknown }) {
    super(`Gave up after ${attempts} attempts: the transaction kept conflicting with concurrent ones`, options);
  }
}

export interface RetryPolicy {
  attempts: number;
  baseDelayMs: number;
}

const defaultRetry: RetryPolicy = { attempts: 5, baseDelayMs: 5 };

/**
 * Runs a stock command as the outermost unit of work (ADR 0011): one SERIALIZABLE
 * transaction scoped to the workspace, retried on SQLSTATE 40001 with jittered
 * backoff. `work` may run more than once, so it must not have effects outside `tx`.
 */
export async function inUnitOfWork<T>(
  sql: Sql,
  workspaceId: WorkspaceId,
  work: (tx: WorkspaceTx) => Promise<T>,
  retry: RetryPolicy = defaultRetry,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await sql.begin('isolation level serializable', async (tx) => {
        await tx`select set_config('app.workspace_id', ${workspaceId}, true)`;
        return work(tx as WorkspaceTx);
      })) as T;
    } catch (error) {
      if ((error as { code?: string }).code !== SERIALIZATION_FAILURE) throw error;
      if (attempt >= retry.attempts) throw new SerializationRetriesExhausted(attempt, { cause: error });
      // Full jitter: a random wait up to an exponentially growing cap.
      await sleep(Math.random() * retry.baseDelayMs * 2 ** attempt);
    }
  }
}
