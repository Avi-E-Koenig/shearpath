// The #183 migration's backfill: surplus decisions made before it get the demo planner's name, and
// row-level security stays forced on the table after the backfill lifted it.
import { afterAll, describe, expect, it } from 'vitest';
import { dbmate, psql, scratchDatabases } from '../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

describe('20261205090000_actor_user_id', () => {
  it('names the demo planner on every surplus decision made before it, and keeps FORCE on', async () => {
    const db = await scratch.migrated();
    // Back to just before this migration, whatever came after it.
    while ((await psql(db, `SELECT max(version) >= '20261205090000' FROM schema_migrations`)).trim() === 't') await dbmate(db, ['rollback']);
    const workspace = await scratch.workspace(db);
    // The part group needn't exist for this: foreign keys are skipped for the one insert.
    await psql(
      db,
      `SET session_replication_role = replica;
       INSERT INTO production.surplus_disposition (workspace_id, part_group_id, disposition, decided_by_role)
       VALUES ('${workspace}', '${crypto.randomUUID()}', 'general_stock', 'planner');`,
    );
    await dbmate(db, ['up']);
    expect(await psql(db, `SELECT decided_by_name || ' ' || coalesce(decided_by_user_id::text, '-') FROM production.surplus_disposition`)).toBe('Dana -\n');
    expect(await psql(db, `SELECT relforcerowsecurity FROM pg_class WHERE oid = 'production.surplus_disposition'::regclass`)).toBe('t\n');
  });
});
