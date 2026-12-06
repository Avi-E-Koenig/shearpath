'use client';
// After signing in with a temporary password the session may only change it (ADR 0022): this
// screen, and nothing else, until it's done.
import { PasswordForm } from '../../shell/PasswordForm';
import { AppHeader } from '../../shell/AppHeader';
import { Centered } from '../../shell/Centered';
import { useScreen } from '../../shell/screen';
import { Unreachable, ViewSkeleton } from '../../shell/states';

export default function ChoosePasswordPage() {
  const { session, ready, unreachable, retry } = useScreen('choose-password');
  return (
    <>
      <AppHeader session={session.data} />
      <Centered>
        {ready && session.data?.account ? (
          <PasswordForm required username={session.data.account.username} back="/" />
        ) : unreachable ? (
          <Unreachable onRetry={retry} />
        ) : (
          <ViewSkeleton />
        )}
      </Centered>
    </>
  );
}
