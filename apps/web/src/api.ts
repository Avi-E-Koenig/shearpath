// The web app's REST calls (ADR 0012), through the proxy's /api. Every command carries a fresh
// Idempotency-Key, so a double click or a retried request is answered from the first one.

const BASE = '/api/v1';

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
    throw new ApiError(response.status, problem.code ?? 'error', problem.detail ?? problem.title ?? `request failed (${response.status})`);
  }
  return body as T;
}

export async function get<T>(path: string): Promise<T> {
  return parse<T>(await fetch(`${BASE}${path}`, { credentials: 'same-origin' }));
}

export async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  });
  return parse<T>(response);
}

/** Pins the visitor's workspace cookie (ADR 0015): joins the current demo workspace if needed. */
export const startSession = () => get<{ workspaceId: string }>('/session');
