import {
  type CommandTarget,
  type Database,
  DomainRefusal,
  idempotent,
  inUnitOfWork,
  readInWorkspace,
  type WorkspaceId,
  type WorkspaceTx,
} from '@shearpath/platform';

/**
 * Runs a command as one idempotent unit of work (ADR 0011, ADR 0012): SERIALIZABLE with retry,
 * the key stored with its effects, a refusal stored too. A repeat with the same key gets the
 * stored answer, a stored refusal included, which is thrown again for the problem-details filter.
 */
export async function runCommand<C, T>(
  db: Database,
  workspaceId: WorkspaceId,
  target: CommandTarget,
  command: C,
  handler: (tx: WorkspaceTx, command: C) => Promise<T>,
): Promise<T> {
  const outcome = await inUnitOfWork(db, workspaceId, (tx) => idempotent(tx, target, command, handler));
  if (!outcome.ok) throw new DomainRefusal(outcome.refusal);
  return outcome.value;
}

/** Runs a query in a read-only transaction scoped to the workspace. */
export const runQuery = <T>(db: Database, workspaceId: WorkspaceId, query: (tx: WorkspaceTx) => Promise<T>) =>
  readInWorkspace(db, workspaceId, query);
