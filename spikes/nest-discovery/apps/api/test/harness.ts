import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll } from 'vitest';
import { connect, type Sql } from '@spike/platform';
import { AppModule } from '../src/app.module.ts';
import { SQL } from '../src/database.module.ts';

// The superuser seeds and inspects across workspaces; the app connects as shearpath_app.
export const adminUrl =
  process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5418/shearpath_test';

/** Boots the whole app once per test file, plus a superuser connection. */
export function useApp() {
  const ctx = {} as { app: INestApplication; admin: Sql; sql: Sql };

  beforeAll(async () => {
    ctx.admin = connect(adminUrl);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    ctx.app = moduleRef.createNestApplication();
    await ctx.app.init();
    ctx.sql = ctx.app.get<Sql>(SQL);
  });

  afterAll(async () => {
    await ctx.app?.close();
    await ctx.admin?.end();
  });

  return ctx;
}

export async function seedSheet(admin: Sql, workspaceId: string, material: string, quantity: number) {
  const [row] = await admin<{ id: string }[]>`
    insert into inventory.sheet (workspace_id, material, quantity)
    values (${workspaceId}, ${material}, ${quantity})
    returning id
  `;
  return row!.id;
}

/** POST a reservation. Each call gets a fresh Idempotency-Key unless one is given; `null` sends none. */
export function postReservation(
  app: INestApplication,
  headers: { workspaceId?: string; key?: string | null },
  body: object | string,
) {
  let req = request(app.getHttpServer()).post('/api/v1/inventory/reservations');
  if (headers.workspaceId) req = req.set('x-workspace-id', headers.workspaceId);
  if (headers.key !== null) req = req.set('idempotency-key', headers.key ?? randomUUID());
  if (typeof body === 'string') req = req.set('content-type', 'application/json');
  return req.send(body);
}
