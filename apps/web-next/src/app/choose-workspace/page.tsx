'use client';
// The workspace picker (#182): after signing in, an account in several workspaces picks one. A new
// session opens there and the page loads afresh in it.
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { failureMessage } from '../../api/problem';
import { switchWorkspace } from '../../api/session';
import { AppHeader } from '../../shell/AppHeader';
import { Centered } from '../../shell/Centered';
import { useScreen } from '../../shell/screen';
import { Unreachable, ViewSkeleton } from '../../shell/states';

export default function ChooseWorkspacePage() {
  const { session, ready, unreachable, retry } = useScreen('choose-workspace');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function pick(id: string) {
    setBusy(true);
    setError(undefined);
    try {
      await switchWorkspace(id);
      window.location.assign('/');
    } catch (failure) {
      setError(failureMessage(failure, 'opening the workspace failed; try again'));
      setBusy(false);
    }
  }

  const workspaces = session.data?.workspaces ?? [];
  return (
    <>
      <AppHeader session={session.data} />
      <Centered>
        {ready ? (
          <Paper component="section" aria-labelledby="picker-title" sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 } }}>
            <Stack spacing={2}>
              <Typography id="picker-title" variant="h2" component="h2">
                Choose a workspace
              </Typography>
              {workspaces.map((workspace) => (
                <Button key={workspace.id} variant="outlined" size="large" disabled={busy} onClick={() => pick(workspace.id)} sx={{ justifyContent: 'flex-start' }}>
                  {workspace.name}
                </Button>
              ))}
              {workspaces.length === 0 && <Typography color="text.secondary">None of your workspaces is open now; ask an administrator.</Typography>}
              {error && <Alert severity="error">{error}</Alert>}
            </Stack>
          </Paper>
        ) : unreachable ? (
          <Unreachable onRetry={retry} />
        ) : (
          <ViewSkeleton />
        )}
      </Centered>
    </>
  );
}
