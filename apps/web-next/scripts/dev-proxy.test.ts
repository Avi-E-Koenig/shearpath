// The dev proxy passes a command and a WebSocket upgrade through to the stack with the browser's
// Host and Origin unchanged, which is what lets the api's origin check accept the dev origin
// (#209). The stack and `next dev` here are stand-ins that record what reached them.
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDevProxy, toStack } from './dev-proxy.ts';

const listening = async (server: Server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
};

/** A stand-in upstream: answers who it is and the headers it got, and upgrades any WebSocket request. */
function upstream(name: string, seen: IncomingHttpHeaders[]) {
  const server = createServer((request, response) => {
    seen.push(request.headers);
    request.resume();
    request.on('end', () => response.writeHead(200, { 'Content-Type': 'text/plain' }).end(`${name} ${request.method} ${request.url}`));
  });
  server.on('upgrade', (request, socket) => {
    seen.push(request.headers);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (data) => socket.write(`${name} echo ${data.toString()}`));
  });
  return server;
}

describe('dev proxy', () => {
  const stackSeen: IncomingHttpHeaders[] = [];
  const nextSeen: IncomingHttpHeaders[] = [];
  const stack = upstream('stack', stackSeen);
  const next = upstream('next', nextSeen);
  let proxy: Server;
  let origin: string;

  beforeAll(async () => {
    const [stackPort, nextPort] = await Promise.all([listening(stack), listening(next)]);
    proxy = createDevProxy({ stack: { host: '127.0.0.1', port: stackPort }, next: { host: '127.0.0.1', port: nextPort } });
    origin = `http://127.0.0.1:${await listening(proxy)}`;
  });
  afterAll(() => {
    for (const server of [proxy, stack, next]) server.close();
  });

  it('sends a command to the stack with the Host and Origin the browser sent, and adds no X-Forwarded-Host', async () => {
    const response = await fetch(`${origin}/api/v1/session/sign-out`, { method: 'POST', headers: { Origin: origin, 'Idempotency-Key': 'k' }, body: '{}' });
    expect(await response.text()).toBe('stack POST /api/v1/session/sign-out');
    const headers = stackSeen.at(-1)!;
    // The api's origin check: the Origin's host must equal the Host it sees.
    expect(new URL(headers.origin!).host).toBe(headers.host);
    expect(headers.host).toBe(new URL(origin).host);
    expect(headers['x-forwarded-host']).toBeUndefined();
    expect(headers['idempotency-key']).toBe('k');
  });

  it('sends pages to next dev', async () => {
    expect(await (await fetch(`${origin}/sign-in`)).text()).toBe('next GET /sign-in');
  });

  it("pipes the live socket's WebSocket upgrade to the stack, Host and Origin unchanged", async () => {
    const { connect } = await import('node:net');
    const { port } = new URL(origin);
    const socket = connect(Number(port), '127.0.0.1');
    await once(socket, 'connect');
    socket.write(`GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`);
    const [handshake] = (await once(socket, 'data')) as [Buffer];
    expect(handshake.toString()).toMatch(/^HTTP\/1\.1 101/);
    socket.write('ping');
    const [echo] = (await once(socket, 'data')) as [Buffer];
    expect(echo.toString()).toBe('stack echo ping');
    socket.destroy();
    const headers = stackSeen.at(-1)!;
    expect(headers).toMatchObject({ host: `127.0.0.1:${port}`, origin });
    expect(headers['x-forwarded-host']).toBeUndefined();
  });

  it('routes only /api and /socket.io to the stack', () => {
    expect(['/api', '/api/v1/session', '/socket.io/?EIO=4'].every(toStack)).toBe(true);
    expect(['/', '/sign-in', '/apiary', '/_next/webpack-hmr'].some(toStack)).toBe(false);
  });
});
