'use client';
// Every screen asks the session where the person must be (session.ts's screenOf) and goes there if
// it's elsewhere: signing in, choosing their password, picking a workspace, or the app.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { type Screen, screenOf, useSession } from '../api/session';

const PATHS: Record<Screen, string> = {
  'sign-in': '/sign-in',
  'choose-password': '/choose-password',
  'choose-workspace': '/choose-workspace',
  app: '/',
};

/** The session, and whether it belongs on `here`; elsewhere, the page moves to where it belongs. */
export function useScreen(here: Screen) {
  const router = useRouter();
  const session = useSession();
  const belongs = session.data === undefined ? undefined : screenOf(session.data);
  useEffect(() => {
    if (belongs && belongs !== here) router.replace(PATHS[belongs]);
  }, [belongs, here, router]);
  return { session, ready: belongs === here };
}
