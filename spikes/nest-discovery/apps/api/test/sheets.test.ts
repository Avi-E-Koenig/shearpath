import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '@spike/platform';
import { AppModule } from '../src/app.module.ts';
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

    const res = await request(app.getHttpServer())
      .get('/api/v1/inventory/sheets')
      .set('x-workspace-id', mine)
      .expect(200);

    expect(res.body.map((s: { material: string; quantity: number }) => [s.material, s.quantity])).toEqual([
      ['aluminium 1mm', 5],
      ['steel 2mm', 3],
    ]);
  });

  it('refuses a request without a valid workspace', async () => {
    await request(app.getHttpServer()).get('/api/v1/inventory/sheets').expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/inventory/sheets')
      .set('x-workspace-id', 'not-a-uuid')
      .expect(400);
  });

  it('connects as shearpath_app, which cannot bypass row-level security', async () => {
    const sql = app.get<Sql>(SQL);
    const [row] = await sql`
      select current_user as role, rolbypassrls as bypass, rolsuper as super
      from pg_roles where rolname = current_user
    `;
    expect(row).toEqual({ role: 'shearpath_app', bypass: false, super: false });
  });

  it('sees no rows when no workspace is set', async () => {
    await seed(randomUUID(), 'steel 2mm', 1);
    const sql = app.get<Sql>(SQL);
    const rows = await sql`select * from inventory.sheet`;
    expect(rows).toHaveLength(0);
  });
});
