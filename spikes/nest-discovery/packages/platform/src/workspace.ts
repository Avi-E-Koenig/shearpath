import { z } from 'zod';
import type { Sql, Tx } from './db.ts';

export const WorkspaceId = z.uuid().brand<'WorkspaceId'>();
export type WorkspaceId = z.infer<typeof WorkspaceId>;

/**
 * Runs `work` in a READ COMMITTED transaction scoped to one workspace.
 * `set_config(..., true)` is `SET LOCAL` with a bound parameter: the setting
 * ends with the transaction, so a pooled connection never leaks it.
 */
export async function readInWorkspace<T>(
  sql: Sql,
  workspaceId: WorkspaceId,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.workspace_id', ${workspaceId}, true)`;
    return work(tx);
  }) as Promise<T>;
}
