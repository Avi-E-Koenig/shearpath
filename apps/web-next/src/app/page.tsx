'use client';
// The app's entry (ADR 0022): the session first. Without one, the sign-in page; with one, the app
// shell, whose role views follow in #208's later tickets.
import Alert from '@mui/material/Alert';
import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from '../api/session';
import { AppHeader } from '../components/AppHeader';

export default function Home() {
  const router = useRouter();
  const session = useSession();

  useEffect(() => {
    if (session.data === null) router.replace('/sign-in');
  }, [session.data, router]);

  const workspace = session.data?.workspaces.find((w) => w.id === session.data?.workspaceId);
  return (
    <>
      <AppHeader session={session.data ?? undefined} />
      <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
        {session.isError ? (
          <Alert severity="error">The server can&apos;t be reached right now. Reload the page to try again.</Alert>
        ) : !session.data ? (
          <Stack spacing={1} aria-busy="true" aria-label="Loading">
            <Skeleton variant="text" width="40%" height={36} />
            <Skeleton variant="rounded" height={120} />
          </Stack>
        ) : (
          <Paper sx={{ p: 3 }}>
            <Typography variant="overline" color="text.secondary">
              Workspace
            </Typography>
            <Typography variant="h1" gutterBottom>
              {workspace?.name ?? (session.data.account ? 'Shearpath' : 'Demo')}
            </Typography>
            <Typography color="text.secondary">
              {session.data.mustChangePassword || session.data.workspaceId === null
                ? 'Choosing your password or a workspace isn’t in this new app yet: finish signing in on the current one.'
                : 'The role views are on their way to this new app. Until then, they’re in the current one.'}
            </Typography>
          </Paper>
        )}
      </Container>
    </>
  );
}
