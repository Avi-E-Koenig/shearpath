import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A running health endpoint; `close` stops accepting and waits for open requests. */
export interface HealthServer {
  readonly port: number;
  close(): Promise<void>;
}

/** Throws (or rejects) when the service is unhealthy. */
export type HealthCheck = () => void | Promise<void>;

/**
 * `GET /health` for services without HTTP of their own (`events`, `solver-worker`), so Compose and
 * operators probe every service the same way (architecture.md §6, observability). It answers
 * `200 {"status":"ok"}` while `check` passes, `503 {"status":"unavailable"}` when it throws, and
 * `404` for anything else. Port 0 picks a free port.
 */
export async function startHealthServer(port: number, check: HealthCheck = () => {}): Promise<HealthServer> {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/health') {
      response.writeHead(404).end();
      return;
    }
    Promise.resolve()
      .then(check)
      .then(
        () => reply(200, 'ok'),
        () => reply(503, 'unavailable'),
      );

    function reply(status: number, state: string) {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ status: state }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve());
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
  };
}
