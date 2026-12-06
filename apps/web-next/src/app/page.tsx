'use client';
// The app's entry: the session first (ADR 0022). Signing in, choosing a password or picking a
// workspace each has its own screen; in the app, `/` goes to the first held role's view (roles.ts).
import Container from '@mui/material/Container';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { resolveRoute } from '../roles';
import { AppHeader } from '../shell/AppHeader';
import { useScreen } from '../shell/screen';
import { EmptyState, Unreachable, ViewSkeleton } from '../shell/states';

export default function Home() {
  const router = useRouter();
  const { session, ready, unreachable, retry } = useScreen('app');
  const resolution = ready && session.data ? resolveRoute(session.data.roles, undefined) : undefined;
  const target = resolution && 'redirect' in resolution ? resolution.redirect : undefined;

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  return (
    <>
      <AppHeader session={session.data} inApp={ready} />
      <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
        {resolution && 'none' in resolution ? (
          <EmptyState title="Your roles have no view here yet.">An administrator can give you a role in this workspace.</EmptyState>
        ) : unreachable ? (
          <Unreachable onRetry={retry} />
        ) : (
          <ViewSkeleton />
        )}
      </Container>
    </>
  );
}
