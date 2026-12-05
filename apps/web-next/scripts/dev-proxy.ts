// The dev loop's front door (#209, ADR 0023): development only, never imported by the app or built
// into the export. The browser talks to this one origin; /api and /socket.io go to the running
// stack's web-next port, everything else to `next dev`. Next's own rewrites can't do this: they
// rewrite Host to the target's, and the api refuses a command (and a WebSocket handshake) whose
// Origin isn't the Host it sees (403 cross-origin). So this passes Host and Origin through as the
// browser sent them, and adds nothing, so the stack's proxy and the api see the dev origin as the
// app's own. WebSocket upgrades (the live socket, and Next's hot reload) are piped as raw bytes.
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';

export interface Upstream {
  host: string;
  port: number;
}

export interface DevProxyOptions {
  /** The running stack's web-next port, for /api and /socket.io. */
  stack: Upstream;
  /** `next dev`, for everything else. */
  next: Upstream;
}

/** Whether a path belongs to the stack rather than to the app. */
export const toStack = (path: string) => path === '/api' || path.startsWith('/api/') || path.startsWith('/socket.io/');

const target = (request: IncomingMessage, options: DevProxyOptions) => (toStack(request.url ?? '/') ? options.stack : options.next);

/** The proxy, not yet listening: call `listen(port, '127.0.0.1')`. */
export function createDevProxy(options: DevProxyOptions): Server {
  const server = createServer((request, response) => {
    const { host, port } = target(request, options);
    // The headers as the browser sent them, Host and Origin included.
    const upstream = httpRequest({ host, port, method: request.method, path: request.url, headers: request.headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.rawHeaders);
      answer.pipe(response);
    });
    upstream.on('error', (error) => {
      if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'text/plain' });
      response.end(`dev proxy: ${host}:${port} is unreachable (${error.message}); is the stack up?`);
    });
    request.pipe(upstream);
  });

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { host, port } = target(request, options);
    const upstream = connect(port, host, () => {
      const lines = [`${request.method} ${request.url} HTTP/${request.httpVersion}`];
      for (let i = 0; i < request.rawHeaders.length; i += 2) lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const close = () => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on('error', close);
    socket.on('error', close);
  });

  return server;
}
