import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Sql } from '@shearpath/platform';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../src/app.module.ts';
import { SQL } from '../src/database.ts';
import { EventsHealth, EventsModule } from '../src/events/events.module.ts';
import { NUMBER_OUTBOX } from '../src/events/outbox-publisher.ts';

/** Stands in for the pool: every query resolves, or rejects when the database is down. */
const fakeSql = (isDown = () => false) =>
  Object.assign(() => (isDown() ? Promise.reject(new Error('connection refused')) : Promise.resolve([])), {
    end: () => Promise.resolve(),
  }) as unknown as Sql;

describe('health', () => {
  let app: INestApplication | INestApplicationContext | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllEnvs();
  });

  async function startApi(sql: Sql) {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SQL)
      .useValue(sql)
      .compile();
    const http = module.createNestApplication();
    app = http;
    configureApp(http);
    await http.init();
    return http;
  }

  it('api answers GET /api/v1/health', async () => {
    const response = await request((await startApi(fakeSql())).getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('api answers 503 while the database is down', async () => {
    const response = await request((await startApi(fakeSql(() => true))).getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: 'unavailable' });
  });

  it('events serves GET /health on HEALTH_PORT until shutdown, healthy while the database answers', async () => {
    vi.stubEnv('HEALTH_PORT', '0');
    let down = false;
    const module = await Test.createTestingModule({ imports: [EventsModule] })
      .overrideProvider(SQL)
      .useValue(fakeSql(() => down))
      .overrideProvider(NUMBER_OUTBOX)
      .useValue(() => Promise.resolve({ skipped: false, numbered: 0 }))
      .compile();
    app = module;
    await module.init();
    const port = module.get(EventsHealth).port;

    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    down = true;
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
    await module.close();
    app = undefined;
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });
});
