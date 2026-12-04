// The web app's REST calls (ADR 0012), through the proxy's /api. Each command carries a key of its
// own (Idempotency-Key), so a network retry of that request is answered once; a second click is a
// second command, which the views prevent by disabling their buttons while one runs.

import type { Role, Session } from '@shearpath/contracts';

const BASE = '/api/v1';

/**
 * The role every request acts in (ADR 0022), sent in the Acting-Role header: the role switch's
 * choice. A demo session holds all four, so the server refuses only what the role may not do.
 */
let actingRole: Role | undefined;

export function actAs(role: Role) {
  actingRole = role;
}

const roleHeader = (): Record<string, string> => (actingRole ? { 'Acting-Role': actingRole } : {});

/** A refusal or failure as problem details: shown to the person as `detail`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

/** Refusals that send the page back through GET /session, which says what comes next (sign in, change the password, pick a workspace). */
const REJOIN = new Set(['workspace-required', 'workspace-retired', 'session-required', 'password-change-required', 'workspace-choice-required']);

async function parse<T>(response: Response): Promise<T> {
  const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const problem = (body ?? {}) as { code?: string; detail?: string; title?: string };
    // The session's own refusals send the page back through GET /session, which answers them itself.
    if (!response.url.endsWith(`${BASE}/session`)) {
      if (REJOIN.has(problem.code ?? '')) await rejoinWorkspace();
    }
    throw new ApiError(response.status, problem.code ?? 'error', problem.detail ?? problem.title ?? `request failed (${response.status})`);
  }
  return body as T;
}

export async function get<T>(path: string): Promise<T> {
  return parse<T>(await fetch(`${BASE}${path}`, { credentials: 'same-origin', headers: roleHeader() }));
}

export async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...roleHeader() },
    body: JSON.stringify(body),
  });
  return parse<T>(response);
}

async function send<T>(method: 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...roleHeader() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return parse<T>(response);
}

export const put = <T>(path: string, body: unknown) => send<T>('PUT', path, body);
export const del = (path: string) => send<void>('DELETE', path);

/** The visitor's session (ADR 0022), as the contract defines it: a demo one has no account and holds the four business roles. */
export type { Session };

/** The workspace this page joined at startup. */
let joined: string | undefined;

/**
 * Gets the visitor's session: in demo mode, joins the current demo workspace if needed. Out of
 * demo mode, without a live session, it fails with 401 session-required: the page signs in.
 */
export async function startSession(): Promise<Session> {
  const session = await get<Session>('/session');
  joined ??= session.workspaceId ?? undefined;
  return session;
}

/** How many requests that replace or end this page's session are in flight. */
let changingSession = 0;

/**
 * Sends a request that replaces or ends this page's session (#204). The server revokes the old
 * session and drops its live socket before this response, with the new session's cookie, arrives:
 * a reload then (the live client rejoining, or a REST 401) would abort the request and lose that
 * cookie. So while one is in flight the page doesn't reload on its own; the caller reloads after.
 */
async function changingSessionWith<T>(request: () => Promise<T>): Promise<T> {
  changingSession++;
  try {
    return await request();
  } finally {
    changingSession--;
  }
}

/** Whether a request that replaces or ends this page's session is in flight: the page's own reload waits for it. */
export const sessionChanging = () => changingSession > 0;

/** Signs in: a new session, in the account's workspace. The page reloads into it. */
export const signIn = (username: string, password: string, sharedDevice: boolean) =>
  changingSessionWith(() => post<Session>('/session/sign-in', { username, password, sharedDevice }));

/** Changes the password, a temporary one included. Every session of the account ends; this page gets a new one. */
export const changePassword = (currentPassword: string, newPassword: string) =>
  changingSessionWith(() => post<Session>('/session/password', { currentPassword, newPassword }));

/** Picks, or switches to, a workspace: a new session there. The page reloads into it. */
export const switchWorkspace = (workspaceId: string) => changingSessionWith(() => post<Session>('/session/workspace', { workspaceId }));

/** Ends the session at once. The page reloads: to the sign-in page, or a new demo session. */
export const signOut = () => changingSessionWith(() => post<void>('/session/sign-out'));

/** Whether the session still pins the workspace this page joined; a demo reset moves it. */
export async function stillJoined(): Promise<boolean> {
  try {
    return (await startSession()).workspaceId === joined;
  } catch (error) {
    // The session ended: not joined any more, and the reload signs in.
    if (error instanceof ApiError && error.status === 401) return false;
    throw error;
  }
}

let rejoining = false;

/**
 * The workspace is gone (a demo reset retired it), was never pinned, or the session ended: join the
 * current one and reload, so every view, the plant's locations and live updates start over in it
 * (ADR 0015). Without a session to join, the reload shows the sign-in page.
 */
export async function rejoinWorkspace(): Promise<void> {
  // A session change in flight reloads the page itself, once its new cookie has arrived (#204).
  if (rejoining || sessionChanging()) return;
  rejoining = true;
  try {
    await startSession();
  } catch {
    // Signed out or expired: the reload asks for a sign-in.
  } finally {
    rejoining = false;
  }
  window.location.reload();
}
