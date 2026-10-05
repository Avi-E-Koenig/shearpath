import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, readInWorkspace, type Sql, WorkspaceId } from '@spike/platform';
import { AppModule } from '../src/app.module.ts';
import { loadConfig } from '../src/config.ts';
import { SQL } from '../src/database.module.ts';
import { adminUrl } from './urls.ts';

describe('GET /api/v1/inventory/sheets', () => {
  let app: INestApplication;
  let admin: Sql;

  beforeAll(async () => {
    admin = connect(adminUrl);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await admin?.end();
  });

  function getSheets(workspaceId?: string) {
    const req = request(app.getHttpServer()).get('/api/v1/inventory/sheets');
    return workspaceId === undefined ? req : req.set('x-workspace-id', workspaceId);
  }

  async function seed(workspaceId: string, material: string, quantity: number) {
    await admin`
      insert into inventory.sheet (workspace_id, material, quantity)
      values (${workspaceId}, ${material}, ${quantity})
    `;
  }

  it("returns only the current workspace's sheets", async () => {
    const mine = randomUUID();
    const theirs = randomUUID();
    await seed(mine, 'steel 2mm', 3);
    await seed(mine, 'aluminium 1mm', 5);
    await seed(theirs, 'steel 2mm', 7);

    const res = await getSheets(mine).expect(200);

    expect(res.body.map((s: { material: string; quantity: number }) => [s.material, s.quantity])).toEqual([
      ['aluminium 1mm', 5],
      ['steel 2mm', 3],
    ]);
  });

  it('refuses a request without a valid workspace', async () => {
    await getSheets().expect(400);
    await getSheets('not-a-uuid').expect(400);
  });

  it('connects as shearpath_app, which cannot bypass row-level security', async () => {
    const sql = app.get<Sql>(SQL);
    const [row] = await sql`
      select current_user as role, rolbypassrls as bypass, rolsuper as super
      from pg_roles where rolname = current_user
    `;
    expect(row).toEqual({ role: 'shearpath_app', bypass: false, super: false });
  });

  it('sees no rows when no workspace is set, on a fresh or a reused connection', async () => {
    const workspaceId = randomUUID();
    await seed(workspaceId, 'steel 2mm', 1);
    // A new pool, so the reserved connection really is fresh.
    const pool = connect(loadConfig().DATABASE_URL);
    const conn = await pool.reserve();
    try {
      // A fresh connection: current_setting(..., true) is NULL.
      const [fresh] = await conn`select current_setting('app.workspace_id', true) as v`;
      expect(fresh!.v).toBeNull();
      expect(await conn`select * from inventory.sheet`).toHaveLength(0);

      // After a transaction-local set_config, the same connection reports '' instead of NULL.
      await conn`begin`;
      await conn`select set_config('app.workspace_id', ${workspaceId}, true)`;
      expect(await conn`select * from inventory.sheet`).toHaveLength(1);
      await conn`commit`;
      const [reused] = await conn`select current_setting('app.workspace_id', true) as v`;
      expect(reused!.v).toBe('');
      expect(await conn`select * from inventory.sheet`).toHaveLength(0);
    } finally {
      conn.release();
      await pool.end();
    }
  });

  it('reads in a read-only transaction', async () => {
    const sql = app.get<Sql>(SQL);
    const workspaceId = WorkspaceId.parse(randomUUID());
    await expect(
      readInWorkspace(sql, workspaceId, (tx) => tx`create temp table t (x int)`),
    ).rejects.toThrow(/read-only transaction/);
  });
});
