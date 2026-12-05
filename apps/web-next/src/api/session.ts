// The visitor's session (ADR 0022) and the requests that replace or end it.
import { useQuery } from '@tanstack/react-query';
import { api, data, type Schemas } from './client';
import { ApiError } from './problem';

export type Session = Schemas['Session'];

export const sessionKey = ['session'] as const;

/**
 * The session: in demo mode, GET /session joins the current demo workspace if needed. Out of demo
 * mode without a live session it answers 401, which resolves here to `null`: the page signs in.
 */
export async function fetchSession(): Promise<Session | null> {
  try {
    return await data(api.GET('/api/v1/session'));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

/** The session as a query; it never refetches by itself, since a change of session reloads the page. */
export const useSession = () => useQuery({ queryKey: sessionKey, queryFn: fetchSession, staleTime: Infinity, retry: false });

/** How many requests that replace or end this page's session are in flight. */
let changingSession = 0;

/**
 * Sends a request that replaces or ends this page's session (#204). The server revokes the old
 * session and drops its live socket before this response, with the new session's cookie, arrives:
 * a reload then would abort the request and lose that cookie. So while one is in flight the page
 * doesn't reload on its own; the caller reloads after.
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

/** Signs in: a new session, in the account's workspace. The page then loads afresh in it. */
export const signIn = (body: Schemas['SignInRequest']) => changingSessionWith(() => data(api.POST('/api/v1/session/sign-in', { body })));

/** Ends the session at once. The page then loads afresh: the sign-in page, or a new demo session. */
export const signOut = () => changingSessionWith(() => data(api.POST('/api/v1/session/sign-out')));
