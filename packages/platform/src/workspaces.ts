import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from './database.ts';
import { sql } from './sql.ts';
import { readInWorkspace, scopeToWorkspace, WorkspaceId } from './workspace.ts';

// The workspace registry (ADR 0015): creating a workspace, finding the demo's current one, and
// checking the one a session is pinned to.

/** Creates a workspace inside a transaction scoped to its own id, which row-level security requires. */
export async function createWorkspace(db: Database, workspace: { name: string; fictional: boolean }): Promise<WorkspaceId> {
  const id = WorkspaceId.parse(randomUUID());
  await db.transaction('read committed', async (tx) => {
    const scoped = await scopeToWorkspace(tx, id);
    await scoped.query(sql`
      insert into platform.workspace (id, name, fictional) values (${id}, ${workspace.name}, ${workspace.fictional})
    `);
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

export type WorkspaceStatus = 'active' | 'retired' | 'unknown';

/** Whether a session's workspace still serves requests; a retired one gets 409 workspace-retired. */
export async function workspaceStatus(db: Database, id: WorkspaceId): Promise<WorkspaceStatus> {
  const rows = await readInWorkspace(db, id, (tx) =>
    tx.query(sql`select retired_at is not null as retired from platform.workspace where id = ${id}`),
  );
  if (rows.length === 0) return 'unknown';
  return z.object({ retired: z.boolean() }).parse(rows[0]).retired ? 'retired' : 'active';
}
