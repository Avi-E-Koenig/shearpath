import { afterEach, describe, expect, it } from 'vitest';
import { type HealthServer, startHealthServer } from '../src/index.ts';

describe('startHealthServer', () => {
  let server: HealthServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  const get = (path: string) => fetch(`http://127.0.0.1:${server!.port}${path}`);

  it('answers 200 while the check passes', async () => {
    server = await startHealthServer(0);
    const response = await get('/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers 503 when the check throws or rejects', async () => {
    server = await startHealthServer(0, () => {
      throw new Error('database unreachable');
    });
    expect((await get('/health')).status).toBe(503);
    await server.close();

    server = await startHealthServer(0, () => Promise.reject(new Error('database unreachable')));
    const response = await get('/health');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('answers 404 for anything but GET /health', async () => {
    server = await startHealthServer(0);
    expect((await get('/')).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${server.port}/health`, { method: 'POST' })).status).toBe(404);
  });

  it('rejects when the port is taken', async () => {
    server = await startHealthServer(0);
    await expect(startHealthServer(server.port)).rejects.toThrow(/EADDRINUSE/);
  });
});
