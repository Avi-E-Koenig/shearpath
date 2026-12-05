'use client';
// The app's failure conventions (#208): a refusal (problem details, 4xx) shows inline beside the
// action that caused it, in the api's words; anything unexpected (the network, a 5xx, a bug) shows
// here, in a global Snackbar that leaves the screen as it was.
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/problem';

/** Whether a failure is unexpected, for the Snackbar, rather than a refusal shown beside its action. */
export const isUnexpected = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

type Listener = (message: string) => void;
const listeners = new Set<Listener>();

/** Shows `error` in the Snackbar if it is unexpected; a refusal is left to the screen that asked. */
export function reportFailure(error: unknown) {
  if (!isUnexpected(error)) return;
  const message = error instanceof ApiError ? error.message : 'Something went wrong talking to the server. Try again in a moment.';
  for (const listener of listeners) listener(message);
}

/** The one Snackbar on the page. */
export function NoticeHost() {
  const [message, setMessage] = useState<string>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listener: Listener = (next) => {
      setMessage(next);
      setOpen(true);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return (
    <Snackbar open={open} autoHideDuration={8000} onClose={() => setOpen(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      <Alert severity="error" variant="filled" onClose={() => setOpen(false)} data-testid="notice">
        {message}
      </Alert>
    </Snackbar>
  );
}
