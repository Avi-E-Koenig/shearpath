'use client';
// A temporary password, shown this once (#185): the server keeps only its hash. It lives in the
// Admin view's state only while this dialog is open: never in storage, the URL or the console.
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useId, useRef, useState } from 'react';

export function TemporaryPassword({ username, password, reason, onClose }: { username: string; password: string; reason: 'created' | 'reset'; onClose: () => void }) {
  const titleId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<'yes' | 'failed'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied('yes');
    } catch {
      // No clipboard here (an insecure origin, say): select it for the person to copy.
      field.current?.select();
      setCopied('failed');
    }
  }
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} maxWidth="xs" fullWidth>
      <DialogTitle id={titleId} component="h2">
        Temporary password for {username}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {reason === 'created' ? 'The account is ready.' : 'The password is reset, and every session of the account has ended.'} Give this password to{' '}
          {username}. It is shown only now: once you close this, it can't be shown again. They choose their own password when they sign in with it.
        </Typography>
        <TextField
          label="Temporary password"
          value={password}
          fullWidth
          inputRef={field}
          slotProps={{
            inputLabel: { shrink: true },
            htmlInput: {
              readOnly: true,
              autoComplete: 'off',
              spellCheck: false,
              'data-testid': 'temporary-password',
              onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.target.select(),
              style: { fontFamily: 'ui-monospace, monospace', fontSize: '1.1rem' },
            },
          }}
        />
        {copied && (
          <Typography role="status" variant="body2" color={copied === 'yes' ? 'success.main' : 'text.secondary'} sx={{ mt: 1 }}>
            {copied === 'yes' ? 'Copied.' : 'Copying failed: it is selected, copy it yourself.'}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={() => void copy()}>
          Copy
        </Button>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
