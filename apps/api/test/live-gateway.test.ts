import type { LiveRefusal } from '@shearpath/contracts';
import { type Database, workspaceStatus, type WorkspaceId } from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieSession } from '../src/http/workspace.ts';
import { LiveGateway } from '../src/live/live.gateway.ts';
import { LiveLink } from '../src/live/live-link.ts';

// The gateway's admit path with its reads stubbed: what it decides when the replica loses its
// adapter connection while a socket is being admitted (ADR 0013). The admit itself is in the
// connection middleware; integration/live-gateway.test.ts covers a loss before or after it.

vi.mock('@shearpath/platform', async (actual) => ({ ...(await actual<typeof import('@shearpath/platform')>()), workspaceStatus: vi.fn() }));
vi.mock('../src/http/workspace.ts', async (actual) => ({ ...(await actual<typeof import('../src/http/workspace.ts')>()), cookieSession: vi.fn() }));

const workspaceId = randomUUID() as WorkspaceId;
const sessionId = randomUUID();

let link: LiveLink;
let gateway: LiveGateway;

/** A handshaking socket stand-in: the fields admit reads and writes. */
const handshaking = () => ({ handshake: { headers: { cookie: 'whatever' } }, data: {} as Record<string, unknown> });
const admit = (socket: ReturnType<typeof handshaking>) =>
  (gateway as unknown as { admit(socket: unknown): Promise<LiveRefusal | undefined> }).admit(socket);

beforeEach(() => {
  link = new LiveLink({} as Database);
  link.listening = true;
  gateway = new LiveGateway({} as Database, {} as Database, link);
  vi.mocked(cookieSession).mockResolvedValue({ id: sessionId, workspaceId, userId: null, mustChangePassword: false } as never);
  vi.mocked(workspaceStatus).mockResolvedValue('active');
});

describe('admitting a socket while the adapter connection is lost (ADR 0013)', () => {
  it('admits a socket when the listener stays up throughout', async () => {
    const socket = handshaking();
    expect(await admit(socket)).toBeUndefined();
    expect(socket.data).toMatchObject({ workspaceId, sessionId });
  });

  it('refuses a socket whose admit spans a loss the listener has already recovered from', async () => {
    // Lost and listening again while the workspace was read: the generation alone tells.
    vi.mocked(workspaceStatus).mockImplementation(async () => {
      link.generation++;
      return 'active';
    });
    const socket = handshaking();
    expect(await admit(socket)).toBe('live-unavailable');
    expect(link.listening).toBe(true);
    expect(socket.data).toEqual({});
  });

  it('refuses a socket whose admit spans a loss not yet recovered from', async () => {
    vi.mocked(workspaceStatus).mockImplementation(async () => {
      link.listening = false;
      link.generation++;
      return 'active';
    });
    const socket = handshaking();
    expect(await admit(socket)).toBe('live-unavailable');
    expect(socket.data).toEqual({});
  });
});
