import { setTimeout as sleep } from 'node:timers/promises';
import type { Database, Transaction } from './database.ts';
import { scopeToWorkspace, type WorkspaceId, type WorkspaceTx } from './workspace.ts';

const SERIALIZATION_FAILURE = '40001';

export class SerializationRetriesExhausted extends Error {
  readonly attempts: number;
  constructor(attempts: number, options: { cause: unknown }) {
    super(`gave up after ${attempts} attempts: the transaction kept conflicting with concurrent ones`, options);
    this.name = 'SerializationRetriesExhausted';
    this.attempts = attempts;
  }
}

export interface RetryPolicy {
  readonly attempts: number;
  readonly baseDelayMs: number;
}

const defaultRetry: RetryPolicy = { attempts: 5, baseDelayMs: 5 };

/**
 * Runs one SERIALIZABLE transaction, retried on SQLSTATE 40001 with jittered backoff, for work
 * that isn't scoped to one workspace, such as the host commands on an account (#184). `work` may
 * run more than once, so it must have no effects outside `tx`, and must make no external calls.
 */
export async function inSerializableRetrying<T>(db: Database, work: (tx: Transaction) => Promise<T>, retry: RetryPolicy = defaultRetry): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction('serializable', work);
    } catch (error) {
      if ((error as { code?: string }).code !== SERIALIZATION_FAILURE) throw error;
      if (attempt >= retry.attempts) throw new SerializationRetriesExhausted(attempt, { cause: error });
      // Full jitter: a random wait up to an exponentially growing cap.
      await sleep(Math.random() * retry.baseDelayMs * 2 ** attempt);
    }
  }
}

/**
 * Runs a command as the outermost unit of work (ADR 0011): one SERIALIZABLE transaction scoped to
 * the workspace, retried on SQLSTATE 40001 with jittered backoff. `work` may run more than once,
 * so it must have no effects outside `tx`, and must make no external calls. Handlers it calls
 * join by taking `tx`; they never open or retry a transaction of their own.
 */
export async function inUnitOfWork<T>(
  db: Database,
  workspaceId: WorkspaceId,
  work: (tx: WorkspaceTx) => Promise<T>,
  retry: RetryPolicy = defaultRetry,
): Promise<T> {
  return inSerializableRetrying(db, async (tx) => work(await scopeToWorkspace(tx, workspaceId)), retry);
}
