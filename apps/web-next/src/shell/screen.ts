'use client';
// Every screen asks the session where the person must be (session.ts's screenOf) and goes there if
// it's elsewhere: signing in, choosing their password, picking a workspace, or the app. Until the
// session arrives the screen shows a skeleton; once a request for it fails (the api unreachable, a
// 404 or a 5xx) it shows `unreachable` instead, with a Retry (#263).
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { type Screen, screenOf, useSession } from '../api/session';

const PATHS: Record<Screen, string> = {
  'sign-in': '/sign-in',
  'choose-password': '/choose-password',
  'choose-workspace': '/choose-workspace',
  app: '/',
};

/**
 * The session, and whether it belongs on `here`; elsewhere, the page moves to where it belongs.
 * `unreachable` while there's no session yet and the last request for it failed; the query keeps
 * retrying an unreachable api by itself, and `retry` asks again at once.
 */
export function useScreen(here: Screen) {
  const router = useRouter();
  const session = useSession();
  const belongs = session.data === undefined ? undefined : screenOf(session.data);
  useEffect(() => {
    if (belongs && belongs !== here) router.replace(PATHS[belongs]);
  }, [belongs, here, router]);
  const unreachable = session.data === undefined && session.failureReason !== null;
  const retry = () => void session.refetch();
  return { session, ready: belongs === here, unreachable, retry };
}
