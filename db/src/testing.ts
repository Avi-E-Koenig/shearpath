import { randomUUID } from 'node:crypto';
import { connect, type Database, WorkspaceId } from '@shearpath/platform';
import { createScratchDatabase, databaseConfig, dbmate, dropDatabase, psql } from './docker.ts';
import type { LoginRole } from './paths.ts';

// The database test harness for every package's integration tests (test/ folders only, by lint).

/**
 * Scratch databases for one test file: each migrated from empty, every pool closed and every
 * database dropped by `cleanUp`, which the file calls in `afterAll`.
 */
export function scratchDatabases() {
  const databases: string[] = [];
  const pools: Database[] = [];

  return {
    async migrated(): Promise<string> {
      const db = await createScratchDatabase();
      databases.push(db);
      await dbmate(db, ['up']);
      return db;
    },

    /** A pool as `user` (`max` connections, 5 by default), closed by `cleanUp`. */
    async pool(db: string, user: LoginRole, max?: number): Promise<Database> {
      const pool = connect(await databaseConfig(db, user), { max });
      pools.push(pool);
      return pool;
    },

    /** A new workspace, inserted as the superuser: services can't create one yet. */
    async workspace(db: string): Promise<WorkspaceId> {
      const id = WorkspaceId.parse(randomUUID());
      await psql(db, `INSERT INTO platform.workspace (id, name, fictional) VALUES ('${id}', 'test', true)`);
      return id;
    },

    async cleanUp() {
      await Promise.all(pools.map((pool) => pool.end()));
      for (const db of databases) await dropDatabase(db);
    },
  };
}

/** A promise and its resolver, to hold a transaction open until the test lets it go. */
export function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}
