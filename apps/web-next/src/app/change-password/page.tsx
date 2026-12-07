'use client';
// Changing the password from the app (the header's Change password): the page then loads afresh in
// the account's new session, on the view it came from.
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { roleOf } from '../../roles';
import { AppHeader } from '../../shell/AppHeader';
import { Centered } from '../../shell/Centered';
import { PasswordForm } from '../../shell/PasswordForm';
import { useScreen } from '../../shell/screen';
import { Unreachable, ViewSkeleton } from '../../shell/states';

function ChangePassword() {
  const router = useRouter();
  const { session, ready, unreachable, retry } = useScreen('app');
  const from = useSearchParams().get('from') ?? '/';
  // Back only to a view: never to an address someone else put in the link.
  const back = roleOf(from) ? from : '/';
  return (
    <>
      <AppHeader session={session.data} inApp />
      <Centered>
        {ready && session.data?.account ? (
          <PasswordForm required={false} username={session.data.account.username} back={back} onCancel={() => router.push(back)} />
        ) : unreachable ? (
          <Unreachable onRetry={retry} />
        ) : (
          <ViewSkeleton />
        )}
      </Centered>
    </>
  );
}

export default function ChangePasswordPage() {
  // The query string is read in the browser only: the static export has no server to read it.
  return (
    <Suspense>
      <ChangePassword />
    </Suspense>
  );
}
