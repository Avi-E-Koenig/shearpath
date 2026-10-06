import type postgres from 'postgres';
import { z } from 'zod';
import type { Sql } from './db.ts';

export const WorkspaceId = z.uuid().brand<'WorkspaceId'>();
export type WorkspaceId = z.infer<typeof WorkspaceId>;

declare const scoped: unique symbol;
/** A transaction with a workspace set. Only this package creates one, so queries can't run unscoped. */
export type WorkspaceTx = postgres.TransactionSql & { readonly [scoped]: true };

/** Scopes a fresh transaction to one workspace; RLS policies read the setting. */
export async function scopeToWorkspace(tx: postgres.TransactionSql, workspaceId: WorkspaceId): Promise<WorkspaceTx> {
  await tx`select set_config('app.workspace_id', ${workspaceId}, true)`;
  return tx as WorkspaceTx;
}

/**
 * Runs `work` in a READ ONLY transaction scoped to one workspace.
 * `set_config(..., true)` is `SET LOCAL` with a bound parameter: the setting
 * ends with the transaction, so a pooled connection never leaks it.
 */
export async function readInWorkspace<T>(
  sql: Sql,
  workspaceId: WorkspaceId,
  work: (tx: WorkspaceTx) => Promise<T>,
): Promise<T> {
  return sql.begin('read only', async (tx) => work(await scopeToWorkspace(tx, workspaceId))) as Promise<T>;
}
