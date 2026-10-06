import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient } from '@spike/api-client';
import { openApiDocument } from '@spike/api-client/document';
import { Problem } from '@spike/contracts';
import { connect } from '@spike/platform';
import { AppModule } from '../src/app.module.ts';
import { SQL } from '../src/database.module.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';
import { REQUIRED_MIGRATIONS } from '../src/startup-check.module.ts';
import { postReservation, seedSheet, useApp } from './harness.ts';

describe('contracts: zod → validation, OpenAPI and a typed client', () => {
  const ctx = useApp();

  const post = (workspaceId: string | undefined, body: object | string) =>
    postReservation(ctx.app, { workspaceId }, body);

  describe('problem details (RFC 9457)', () => {
    it('refuses an invalid request through validation', async () => {
      const res = await post(randomUUID(), { sheetId: 'nope', quantity: 0 })
        .expect(400)
        .expect('content-type', /application\/problem\+json/);
      const problem = Problem.parse(res.body);
      expect(problem.code).toBe('validation-failed');
      expect(problem.errors?.map((e) => e.path).sort()).toEqual(['quantity', 'sheetId']);
    });

    it('reports a missing workspace', async () => {
      const res = await post(undefined, { sheetId: randomUUID(), quantity: 1 }).expect(400);
      expect(Problem.parse(res.body).code).toBe('workspace-required');
    });

    it('reports a domain rule with its stable code', async () => {
      const workspaceId = randomUUID();
      const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 0);
      const res = await post(workspaceId, { sheetId, quantity: 1 }).expect(409);
      expect(Problem.parse(res.body)).toMatchObject({ code: 'insufficient-free-stock', status: 409 });
    });

    it('keeps the status of a framework error, such as malformed JSON', async () => {
      const res = await post(randomUUID(), '{bad').expect(400);
      expect(Problem.parse(res.body).code).toBe('bad-request');
    });

    it('answers an unknown route with a problem too', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/v1/nope').expect(404);
      expect(Problem.parse(res.body).code).toBe('not-found');
    });
  });

  it('matches the committed OpenAPI document (regenerate with `pnpm generate`)', async () => {
    const committed = JSON.parse(await readFile(openApiDocument, 'utf8'));
    expect(buildOpenApiDocument(ctx.app)).toEqual(committed);
  });

  describe('the generated client', () => {
    let baseUrl: string;

    beforeAll(async () => {
      await ctx.app.listen(0, '127.0.0.1');
      baseUrl = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
    });

    it('calls the endpoints with typed requests and responses', async () => {
      const workspaceId = randomUUID();
      const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 2);
      const api = createApiClient(baseUrl);
      const headers = { 'x-workspace-id': workspaceId };

      const reserved = await api.POST('/api/v1/inventory/reservations', {
        params: { header: { ...headers, 'Idempotency-Key': randomUUID() } },
        body: { sheetId, quantity: 1 },
      });
      expect(reserved.data).toMatchObject({ sheetId, quantity: 1 });

      const sheets = await api.GET('/api/v1/inventory/sheets', { params: { header: headers } });
      expect(sheets.data?.map((s) => s.quantity)).toEqual([2]);

      const refused = await api.POST('/api/v1/inventory/reservations', {
        params: { header: { ...headers, 'Idempotency-Key': randomUUID() } },
        body: { sheetId, quantity: 5 },
      });
      expect(refused.error?.code).toBe('insufficient-free-stock');
    });
  });

  it('declares the catch-all 500 problem on every operation', () => {
    const doc = buildOpenApiDocument(ctx.app);
    const operations = Object.values(doc.paths).flatMap((path) => Object.values(path));
    expect(operations.length).toBeGreaterThan(0);
    for (const operation of operations) {
      expect(operation.responses['500']?.content?.['application/problem+json']).toBeDefined();
    }
  });
});

describe('an unexpected failure', () => {
  // The same app, but its database pool points at a closed port, so every query fails in a way
  // no domain rule expects.
  let app: INestApplication;
  let broken: ReturnType<typeof connect>;

  beforeAll(async () => {
    broken = connect('postgres://nobody:nothing@127.0.0.1:1/none');
    // With no required migrations, the startup check has nothing to query, so the app starts.
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SQL)
      .useValue(broken)
      .overrideProvider(REQUIRED_MIGRATIONS)
      .useValue([])
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
  });

  afterAll(() => app?.close());

  it('reaches the generated client as a declared, typed 500 problem with no internals', async () => {
    const api = createApiClient(`http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    const res = await api.GET('/api/v1/inventory/sheets', { params: { header: { 'x-workspace-id': randomUUID() } } });

    expect(res.response.status).toBe(500);
    expect(res.response.headers.get('content-type')).toMatch(/application\/problem\+json/);
    expect(Problem.parse(res.error)).toEqual({
      type: '/problems/internal-error',
      title: 'internal error',
      status: 500,
      code: 'internal-error',
    });
    expect(JSON.stringify(res.error)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|nobody/);
  });
});
