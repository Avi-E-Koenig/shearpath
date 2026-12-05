'use client';
// Changing the password (#182): required after signing in with a temporary password, when the app
// shows nothing else, or chosen from the header. Every session of the account ends; the page then
// loads afresh in its new one, back where the person was.
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, useState } from 'react';
import { failureMessage } from '../api/problem';
import { changePassword } from '../api/session';

export function PasswordForm({ required, username, back, onCancel }: { required: boolean; username: string; back: string; onCancel?: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    if (next !== again) {
      setError('the new passwords differ');
      return;
    }
    setBusy(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
      window.location.assign(back);
    } catch (failure) {
      setError(failureMessage(failure, 'changing the password failed; try again'));
      setBusy(false);
    }
  }

  return (
    <Paper sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 } }}>
      <Stack component="form" spacing={2} aria-labelledby="password-title" onSubmit={submit}>
        <Typography id="password-title" variant="h2" component="h2">
          {required ? 'Choose your password' : 'Change password'}
        </Typography>
        {required && <Typography color="text.secondary">You signed in with a temporary password. Choose your own to continue.</Typography>}
        {/* For password managers, which file the new password under this username. */}
        <input name="username" autoComplete="username" value={username} readOnly hidden />
        <TextField
          label={required ? 'Temporary password' : 'Current password'}
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <TextField
          label="New password (12 to 128 characters)"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          value={next}
          onChange={(event) => setNext(event.target.value)}
          slotProps={{ htmlInput: { minLength: 12, maxLength: 128 } }}
        />
        <TextField
          label="New password again"
          name="newPasswordAgain"
          type="password"
          autoComplete="new-password"
          required
          value={again}
          onChange={(event) => setAgain(event.target.value)}
        />
        {error && <Alert severity="error">{error}</Alert>}
        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" size="medium" disabled={busy}>
            Change password
          </Button>
          {onCancel && (
            <Button size="medium" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}
