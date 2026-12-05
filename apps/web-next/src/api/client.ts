// The app's REST calls (ADR 0012), through the proxy's /api on this page's own origin. Every path,
// request and response type comes from openapi.json (`pnpm generate`); none is written by hand.
// Each command carries a key of its own (Idempotency-Key), so a network retry of that request is
// answered once; a second click is a second command, which the screens prevent by disabling their
// buttons while one runs.
import createClient, { type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema.gen';
import { toApiError } from './problem';

export type Schemas = components['schemas'];
export type Role = Schemas['Session']['roles'][number];

/**
 * The role every request acts in (ADR 0022), sent in the Acting-Role header. The route picks it
 * (#208); until a view sets one, requests go without it, as GET /session may.
 */
let actingRole: Role | undefined;

export function actAs(role: Role | undefined) {
  actingRole = role;
}

const headers: Middleware = {
  onRequest({ request }) {
    if (actingRole) request.headers.set('Acting-Role', actingRole);
    if (request.method === 'POST') request.headers.set('Idempotency-Key', crypto.randomUUID());
    return request;
  },
};

export const api = createClient<paths>({ baseUrl: '', credentials: 'same-origin' });
api.use(headers);

/** A call's data, or its refusal thrown as an ApiError (problem details). */
export async function data<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) throw toApiError(response.status, error);
  return data as T;
}
