// The web app's REST calls (ADR 0012), through the proxy's /api. Each command carries a key of its
// own (Idempotency-Key), so a network retry of that request is answered once; a second click is a
// second command, which the views prevent by disabling their buttons while one runs.

const BASE = '/api/v1';

/**
 * The role every request acts in (ADR 0022), sent in the Acting-Role header: the role switch's
 * choice. A demo session holds all four, so the server refuses only what the role may not do.
 */
let actingRole: string | undefined;

export function actAs(role: string) {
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

async function parse<T>(response: Response): Promise<T> {
  const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const problem = (body ?? {}) as { code?: string; detail?: string; title?: string };
    if (problem.code === 'workspace-required' || problem.code === 'workspace-retired') await rejoinWorkspace();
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

/** Gets the visitor a session (ADR 0022): joins the current demo workspace if needed. */
/** The workspace this page joined at startup. */
let joined: string | undefined;

export async function startSession(): Promise<string> {
  const { workspaceId } = await get<{ workspaceId: string }>('/session');
  joined ??= workspaceId;
  return workspaceId;
}

/** Whether the session still pins the workspace this page joined; a demo reset moves it. */
export async function stillJoined(): Promise<boolean> {
  return (await startSession()) === joined;
}

let rejoining = false;

/**
 * The workspace is gone (a demo reset retired it) or was never pinned: join the current one and
 * reload, so every view, the plant's locations and live updates start over in it (ADR 0015).
 */
export async function rejoinWorkspace(): Promise<void> {
  if (rejoining) return;
  rejoining = true;
  try {
    await startSession();
  } finally {
    rejoining = false;
  }
  window.location.reload();
}
