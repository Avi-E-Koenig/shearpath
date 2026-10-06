import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll } from 'vitest';
import { connect, type Sql } from '@spike/platform';
import { AppModule } from '../src/app.module.ts';
import { SQL } from '../src/database.module.ts';
import { PostgresIoAdapter } from '../src/live/postgres-io.adapter.ts';

// The superuser seeds and inspects across workspaces; the app connects as shearpath_app.
// test/env.ts sets it before any test file loads.
export const adminUrl = process.env.ADMIN_DATABASE_URL as string;

/**
 * Boots the whole app once per test file, plus a superuser connection. With `listenOn`, it also
 * serves HTTP and Socket.IO (postgres adapter) on that port on every interface, for nginx.
 */
export function useApp({ listenOn }: { listenOn?: number } = {}) {
  const ctx = {} as { app: INestApplication; admin: Sql; sql: Sql };

  beforeAll(async () => {
    ctx.admin = connect(adminUrl);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    ctx.app = moduleRef.createNestApplication();
    if (listenOn) {
      ctx.app.useWebSocketAdapter(new PostgresIoAdapter(ctx.app));
      await ctx.app.listen(listenOn, '0.0.0.0');
    } else {
      await ctx.app.init();
    }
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

/** The total reserved from a sheet, read as the superuser across workspaces. */
export async function reservedTotal(admin: Sql, sheetId: string): Promise<number> {
  const [row] = await admin<{ total: number }[]>`
    select coalesce(sum(quantity), 0)::int as total from inventory.reservation where sheet_id = ${sheetId}
  `;
  return row!.total;
}

/**
 * A test-only race barrier. A trigger parks every reservation insert for a registered workspace on
 * an advisory lock the test holds, so each racer's first attempt has done all its reads before any
 * of them writes; released, the inserts go ahead together, and retries pass straight through.
 * Names and lock key are unique per use, so test files running in parallel don't share a trigger.
 */
export function useRaceBarrier(ctx: { admin: Sql }) {
  const id = randomUUID().replaceAll('-', '').slice(0, 12);
  const key = Number.parseInt(id.slice(0, 7), 16);
  const table = `public.test_barrier_${id}`;
  const fn = `public.test_barrier_wait_${id}`;
  const trigger = `test_barrier_${id}`;

  beforeAll(async () => {
    await ctx.admin.unsafe(`
      create table ${table} (workspace_id uuid primary key);
      create function ${fn}() returns trigger language plpgsql security definer as $$
      begin
        if exists (select 1 from ${table} where workspace_id = new.workspace_id) then
          perform pg_advisory_xact_lock_shared(${key});
        end if;
        return new;
      end $$;
      create trigger ${trigger} before insert on inventory.reservation
        for each row execute function ${fn}();
    `);
  });

  afterAll(async () => {
    await ctx.admin.unsafe(`
      drop trigger if exists ${trigger} on inventory.reservation;
      drop function if exists ${fn}();
      drop table if exists ${table};
    `);
  });

  return {
    /** Starts the racers with `workspaceId`'s inserts parked, waits until `count` are parked, then releases them. */
    async race<T>(workspaceId: string, count: number, start: () => Promise<T>[]): Promise<PromiseSettledResult<T>[]> {
      await ctx.admin.unsafe(`insert into ${table} (workspace_id) values ($1)`, [workspaceId]);
      const gate = await ctx.admin.reserve();
      await gate`select pg_advisory_lock(${key})`;
      const racers = start();
      try {
        for (const begun = Date.now(); ; ) {
          const [row] = await ctx.admin<{ waiting: number }[]>`
            select count(*)::int as waiting from pg_locks
            where locktype = 'advisory' and objid = ${key} and not granted
          `;
          if (row!.waiting === count) break;
          if (Date.now() - begun > 5_000) throw new Error(`only ${row!.waiting} of ${count} racers reached the barrier`);
          await new Promise((r) => setTimeout(r, 20));
        }
      } finally {
        await gate`select pg_advisory_unlock(${key})`;
        gate.release();
      }
      return Promise.allSettled(racers);
    },
  };
}

/** Polls `read` until `done` holds, and fails after `ms`, so a missed wait can't pass silently. */
export async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean, ms = 5_000): Promise<T> {
  for (const start = Date.now(); ; ) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() - start > ms) throw new Error(`gave up waiting after ${ms} ms; last value: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
