import { randomUUID } from 'node:crypto';
import { connect, type Sql, WorkspaceId } from '@shearpath/platform';
import { createScratchDatabase, databaseConfig, dbmate, dropDatabase, psql } from '../src/index.ts';
import type { LoginRole } from '../src/paths.ts';

/**
 * Scratch databases for one test file: each migrated from empty, every pool closed and every
 * database dropped by `cleanUp`, which the file calls in `afterAll`.
 */
export function scratchDatabases() {
  const databases: string[] = [];
  const pools: Sql[] = [];

  return {
    async migrated(): Promise<string> {
      const db = await createScratchDatabase();
      databases.push(db);
      await dbmate(db, ['up']);
      return db;
    },

    /** A pool as `user`, closed by `cleanUp`. */
    async pool(db: string, user: LoginRole): Promise<Sql> {
      const sql = connect(await databaseConfig(db, user));
      pools.push(sql);
      return sql;
    },

    /** A new workspace, inserted as the superuser: services can't create one yet. */
    async workspace(db: string): Promise<WorkspaceId> {
      const id = WorkspaceId.parse(randomUUID());
      await psql(db, `INSERT INTO platform.workspace (id, name, fictional) VALUES ('${id}', 'test', true)`);
      return id;
    },

    async cleanUp() {
      await Promise.all(pools.map((sql) => sql.end()));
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
