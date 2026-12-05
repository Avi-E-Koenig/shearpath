'use client';
// The sign-in page (ADR 0022): out of demo mode, without a live session, the app shows only this.
// A device counts as shared unless the person says it isn't: a shared device's session ends after
// a short idle time. A refusal (a wrong password, a disabled account, too many attempts) shows
// beside the form in the api's own words. A visitor who already has a session, a demo one
// included, goes straight on.
import LoginIcon from '@mui/icons-material/Login';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { failureMessage } from '../../api/problem';
import { signIn, useSession } from '../../api/session';
import { AppHeader } from '../../components/AppHeader';

export default function SignInPage() {
  const router = useRouter();
  const session = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [sharedDevice, setSharedDevice] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (session.data) router.replace('/');
  }, [session.data, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await signIn({ username, password, sharedDevice });
      // Start over in the new session: its workspace, its roles, its live updates.
      window.location.assign('/');
    } catch (failure) {
      setError(failureMessage(failure, 'signing in failed; try again'));
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <>
      <AppHeader />
      <Box component="main" sx={{ display: 'flex', justifyContent: 'center', px: 2, py: { xs: 4, sm: 8 } }}>
        <Paper sx={{ width: '100%', maxWidth: 380, p: { xs: 3, sm: 4 } }}>
          {session.data === null ? (
            <Stack component="form" spacing={2} aria-labelledby="sign-in-title" onSubmit={submit}>
              <Typography id="sign-in-title" variant="h1" component="h1">
                Sign in
              </Typography>
              <TextField
                label="Username"
                name="username"
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false } }}
              />
              <TextField
                label="Password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <FormControlLabel
                control={<Checkbox name="sharedDevice" checked={sharedDevice} onChange={(event) => setSharedDevice(event.target.checked)} />}
                label="This is a shared device (signs out after a short idle time)"
              />
              {error && <Alert severity="error">{error}</Alert>}
              <Button type="submit" variant="contained" size="medium" startIcon={<LoginIcon />} disabled={busy}>
                Sign in
              </Button>
            </Stack>
          ) : session.isError ? (
            <Alert severity="error">The server can&apos;t be reached right now. Reload the page to try again.</Alert>
          ) : (
            <Stack spacing={2} aria-busy="true" aria-label="Loading">
              <Skeleton variant="text" width="50%" height={40} />
              <Skeleton variant="rounded" height={40} />
              <Skeleton variant="rounded" height={40} />
              <Skeleton variant="rounded" height={36} />
            </Stack>
          )}
        </Paper>
      </Box>
    </>
  );
}
