// `pnpm --filter @shearpath/web-next dev`: `next dev` with hot reload behind the dev proxy
// (dev-proxy.ts), at http://127.0.0.1:3001, against the running stack's web-next port. Start the
// stack first (`pnpm stack:smoke`). WEB_NEXT_DEV_PORT and PROXY_NEXT_PORT override the ports.
import { spawn } from 'node:child_process';
import { createDevProxy } from './dev-proxy.ts';

const port = Number(process.env.WEB_NEXT_DEV_PORT ?? 3001);
const nextPort = port + 1;
const stack = { host: '127.0.0.1', port: Number(process.env.PROXY_NEXT_PORT ?? 8421) };

const next = spawn('next', ['dev', '--hostname', '127.0.0.1', '--port', String(nextPort)], { stdio: 'inherit' });
next.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => next.kill(signal));

createDevProxy({ stack, next: { host: '127.0.0.1', port: nextPort } }).listen(port, '127.0.0.1', () => {
  console.log(`web-next dev: http://127.0.0.1:${port} (next dev on ${nextPort}, /api and /socket.io to the stack on ${stack.port})`);
});
