import { event } from '@shearpath/contracts';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from './database.ts';
import { recordEvent } from './outbox.ts';
import { sql } from './sql.ts';
import { inUnitOfWork } from './unit-of-work.ts';
import { readInWorkspace, WorkspaceId, type WorkspaceTx } from './workspace.ts';

// The workspace registry (ADR 0015): creating a workspace, finding the demo's current one, and
// checking the one a session is pinned to.

/**
 * Creates a workspace inside a transaction scoped to its own id, which row-level security requires.
 * `setUp` runs in the same transaction, so nobody finds the workspace before what it starts with.
 */
export async function createWorkspace(
  db: Database,
  workspace: { name: string; fictional: boolean },
  setUp: (tx: WorkspaceTx) => Promise<void> = async () => undefined,
): Promise<WorkspaceId> {
  const id = WorkspaceId.parse(randomUUID());
  await inUnitOfWork(db, id, async (tx) => {
    await tx.query(sql`
      insert into platform.workspace (id, name, fictional) values (${id}, ${workspace.name}, ${workspace.fictional})
    `);
    await setUp(tx);
  });
  return id;
}

/** The newest fictional workspace not yet retired: where a new demo visitor's session goes. */
export async function currentDemoWorkspace(db: Database): Promise<WorkspaceId | undefined> {
  const rows = await db.query(sql`
    select id from platform.workspace where fictional and retired_at is null
    order by created_at desc, id limit 1
  `);
  return rows[0] && WorkspaceId.parse((rows[0] as { id: string }).id);
}

/** Every fictional workspace not yet retired, newest first: what a demo reset retires. */
export async function activeDemoWorkspaces(db: Database): Promise<WorkspaceId[]> {
  const rows = await db.query(sql`
    select id from platform.workspace where fictional and retired_at is null
    order by created_at desc, id
  `);
  return rows.map((row) => WorkspaceId.parse((row as { id: string }).id));
}

/**
 * Retires a demo workspace replaced by a reset (ADR 0015), in its own transaction: from the commit
 * on, its sessions are refused (409 workspace-retired, connect_error), and WorkspaceRetired tells
 * its connected browsers to rejoin `replacedBy`. Nothing in it is deleted. False if it was retired
 * already.
 */
export async function retireWorkspace(db: Database, id: WorkspaceId, replacedBy: WorkspaceId): Promise<boolean> {
  return inUnitOfWork(db, id, async (tx) => {
    const rows = await tx.query(sql`
      update platform.workspace set retired_at = now() where id = ${id} and retired_at is null returning id
    `);
    if (rows.length === 0) return false;
    await recordEvent(tx, event('WorkspaceRetired', 1, { replacedBy }));
    return true;
  });
}

export type WorkspaceStatus = 'active' | 'retired' | 'unknown';

/** Whether a session's workspace still serves requests; a retired one gets 409 workspace-retired. */
export async function workspaceStatus(db: Database, id: WorkspaceId): Promise<WorkspaceStatus> {
  const rows = await readInWorkspace(db, id, (tx) =>
    tx.query(sql`select retired_at is not null as retired from platform.workspace where id = ${id}`),
  );
  if (rows.length === 0) return 'unknown';
  return z.object({ retired: z.boolean() }).parse(rows[0]).retired ? 'retired' : 'active';
}

/**
 * The names of those of these workspaces that still serve requests, in the order given: the
 * workspace picker's list (#182). Each is read in its own scope, as row-level security allows.
 */
export async function activeWorkspaceNames(db: Database, ids: readonly WorkspaceId[]): Promise<{ id: WorkspaceId; name: string }[]> {
  const found = await Promise.all(
    ids.map(async (id) => {
      const rows = await readInWorkspace(db, id, (tx) =>
        tx.query(sql`select name from platform.workspace where id = ${id} and retired_at is null`),
      );
      return rows.length === 0 ? undefined : { id, name: z.object({ name: z.string() }).parse(rows[0]).name };
    }),
  );
  return found.filter((workspace) => workspace !== undefined);
}
