// The app's REST calls (ADR 0012), through the proxy's /api on this page's own origin. Every path,
// request and response type comes from openapi.json (`pnpm generate`); none is written by hand.
// Each command carries a key of its own (Idempotency-Key), so a network retry of that request is
// answered once; a second click is a second command, which the screens prevent by disabling their
// buttons while one runs.
import createClient, { type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema.gen';
import { ApiError, toApiError } from './problem';

export type Schemas = components['schemas'];

/** An operation as callers see it: Acting-Role comes from the route (the middleware below), never from a call. */
type WithoutRoleHeader<Operation> = Operation extends { parameters: { header: infer Header } }
  ? Omit<Operation, 'parameters'> & { parameters: Omit<Operation['parameters'], 'header'> & { header?: Omit<Header, 'Acting-Role'> } }
  : Operation;

/** openapi.json's paths with the Acting-Role header left to the route; every other type is as generated. */
export type RoutedPaths = { [Path in keyof paths]: { [Method in keyof paths[Path]]: Method extends 'parameters' ? paths[Path][Method] : WithoutRoleHeader<paths[Path][Method]> } };
export type Role = Schemas['Session']['roles'][number];
export type Session = Schemas['Session'];

const SESSION = '/api/v1/session';
/** The session's own endpoints: they act in no role, and answer their own refusals. */
const isSessionPath = (path: string) => path === SESSION || path.startsWith(`${SESSION}/`);

/**
 * The role every request acts in (ADR 0022), sent in the Acting-Role header: the role of the view
 * the route shows (roles.ts). Only the session's own endpoints go without it.
 */
let actingRole: Role | undefined;

export function actAs(role: Role) {
  actingRole = role;
}

const headers: Middleware = {
  onRequest({ request, schemaPath }) {
    if (actingRole && !isSessionPath(schemaPath)) request.headers.set('Acting-Role', actingRole);
    if (request.method === 'POST') request.headers.set('Idempotency-Key', crypto.randomUUID());
    return request;
  },
};

export const api = createClient<RoutedPaths>({ baseUrl: '', credentials: 'same-origin' });
api.use(headers);

/** Refusals that send the page back through GET /session, which says what comes next (sign in, change the password, pick a workspace). */
const REJOIN = new Set(['workspace-required', 'workspace-retired', 'session-required', 'password-change-required', 'workspace-choice-required']);

/** A call's data, or its refusal thrown as an ApiError (problem details). */
export async function data<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) {
    const failure = toApiError(response.status, error);
    // The session's own refusals are answered by GET /session itself.
    if (REJOIN.has(failure.code) && !isSessionPath(new URL(response.url, window.location.href).pathname)) await rejoinWorkspace();
    throw failure;
  }
  return data as T;
}

/** The workspace this page joined when it loaded. */
let joined: string | undefined;

/**
 * Gets the visitor's session: in demo mode, joins the current demo workspace if needed. Out of
 * demo mode, without a live session, it fails with 401 session-required: the page signs in.
 */
export async function startSession(): Promise<Session> {
  const session = await data(api.GET(SESSION));
  joined ??= session.workspaceId ?? undefined;
  return session;
}

/** How many requests that replace or end this page's session are in flight. */
let changingSession = 0;

/**
 * Sends a request that replaces or ends this page's session (#204). The server revokes the old
 * session and drops its live socket before this response, with the new session's cookie, arrives:
 * a reload then (the live client rejoining, or a REST refusal) would abort the request and lose
 * that cookie. So while one is in flight the page doesn't reload on its own; the caller loads the
 * page afresh after.
 */
export async function changingSessionWith<T>(request: () => Promise<T>): Promise<T> {
  changingSession++;
  try {
    return await request();
  } finally {
    changingSession--;
  }
}

/** Whether a request that replaces or ends this page's session is in flight: the page's own reload waits for it. */
export const sessionChanging = () => changingSession > 0;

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
 * current one and reload, so every view, the plant and live updates start over in it (ADR 0015).
 * Without a session to join, the reload shows the sign-in page.
 */
export async function rejoinWorkspace(): Promise<void> {
  // A session change in flight loads the page itself, once its new cookie has arrived (#204).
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
