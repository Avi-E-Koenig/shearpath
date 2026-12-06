// The visitor's session (ADR 0022), and the requests that replace or end it. Each of those keeps
// the #204 guard (changingSessionWith) and is followed by a fresh page load in the new session.
import { useQuery } from '@tanstack/react-query';
import { api, changingSessionWith, data, type Schemas, type Session, startSession } from './client';
import { ApiError } from './problem';

export type { Session };

export const sessionKey = ['session'] as const;

/** The session, or `null` without one (401): the page signs in. */
export async function fetchSession(): Promise<Session | null> {
  try {
    return await startSession();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

/**
 * The session as a query. It never refetches by itself, since a change of session loads the page
 * afresh; when the api can't be reached it tries again, ever more slowly, until it can.
 */
export const useSession = () =>
  useQuery({
    queryKey: sessionKey,
    queryFn: fetchSession,
    staleTime: Infinity,
    retry: (_, error) => !(error instanceof ApiError),
    retryDelay: (failures) => Math.min(1000 * 2 ** failures, 15_000),
  });

/** Where the session says the person must be: signing in, choosing their password, picking a workspace, or in the app. */
export type Screen = 'sign-in' | 'choose-password' | 'choose-workspace' | 'app';

export function screenOf(session: Session | null): Screen {
  if (!session) return 'sign-in';
  if (session.mustChangePassword) return 'choose-password';
  if (session.workspaceId === null) return 'choose-workspace';
  return 'app';
}

/** Signs in: a new session, in the account's workspace. The page then loads afresh in it. */
export const signIn = (body: Schemas['SignInRequest']) => changingSessionWith(() => data(api.POST('/api/v1/session/sign-in', { body })));

/** Changes the password, a temporary one included. Every session of the account ends; this page gets a new one. */
export const changePassword = (body: Schemas['ChangePasswordRequest']) => changingSessionWith(() => data(api.POST('/api/v1/session/password', { body })));

/** Picks, or switches to, a workspace: a new session there. The page then loads afresh in it. */
export const switchWorkspace = (workspaceId: string) => changingSessionWith(() => data(api.POST('/api/v1/session/workspace', { body: { workspaceId } })));

/** Ends the session at once. The page then loads afresh: the sign-in page, or a new demo session. */
export const signOut = () => changingSessionWith(() => data(api.POST('/api/v1/session/sign-out')));
