import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../src/app.module.ts';
import { EventsHealth, EventsModule } from '../src/events/events.module.ts';

describe('health', () => {
  let app: INestApplication | INestApplicationContext | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllEnvs();
  });

  it('api answers GET /api/v1/health', async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const http = module.createNestApplication();
    app = http;
    configureApp(http);
    await http.init();

    const response = await request(http.getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('events serves GET /health on HEALTH_PORT until shutdown', async () => {
    vi.stubEnv('HEALTH_PORT', '0');
    const module = await Test.createTestingModule({ imports: [EventsModule] }).compile();
    app = module;
    await module.init();
    const port = module.get(EventsHealth).port;

    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    await module.close();
    app = undefined;
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });
});
