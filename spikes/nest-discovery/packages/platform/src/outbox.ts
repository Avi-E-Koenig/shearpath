import type { WorkspaceTx } from './workspace.ts';

/** Writes an event in the command's transaction, so it exists only if the change commits (ADR 0006). */
export async function recordEvent(tx: WorkspaceTx, type: string, payload: Record<string, unknown>): Promise<void> {
  // workspace_id defaults from the transaction's workspace setting.
  await tx`insert into platform.outbox_event (type, payload) values (${type}, ${tx.json(payload as never)})`;
}
