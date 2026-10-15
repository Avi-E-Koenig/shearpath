import { z } from 'zod';
import type { Database, Transaction } from './database.ts';
import { sql } from './sql.ts';

export const WorkspaceId = z.uuid().brand<'WorkspaceId'>();
export type WorkspaceId = z.infer<typeof WorkspaceId>;

declare const scoped: unique symbol;
/**
 * A transaction scoped to one workspace. Only this package creates one, so repositories that take
 * it can't run unscoped (ADR 0015). It is also what a joined handler receives: a command that
 * calls another context's command passes its own transaction, and only the outermost unit of work
 * commits and retries (ADR 0011).
 */
export type WorkspaceTx = Transaction & { readonly [scoped]: true };

/**
 * Sets the transaction's workspace, which every row-level security policy and workspace_id
 * default reads through platform.current_workspace_id(). `set_config(..., true)` is `SET LOCAL`
 * with a bound parameter: it ends with the transaction, so a pooled connection never leaks it.
 */
export async function scopeToWorkspace(tx: Transaction, workspaceId: WorkspaceId): Promise<WorkspaceTx> {
  await tx.query(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
  return tx as WorkspaceTx;
}

/** Runs `work` in a READ ONLY transaction scoped to one workspace: for queries. */
export function readInWorkspace<T>(
  db: Database,
  workspaceId: WorkspaceId,
  work: (tx: WorkspaceTx) => Promise<T>,
): Promise<T> {
  return db.transaction('read only', async (tx) => work(await scopeToWorkspace(tx, workspaceId)));
}
