'use client';
// The confirmation before a destructive change to a member (#252): removing them from the
// workspace, or resetting their password. Cancel has the focus; Escape or a click outside cancels,
// except while the change is running, when the confirm button shows busy and takes no second press.
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import { useId, useRef, useState } from 'react';

export type MemberAction = 'remove' | 'reset';

export function ConfirmMemberAction({
  action,
  username,
  workspace,
  onConfirm,
  onCancel,
}: {
  action: MemberAction;
  username: string;
  /** The workspace's name, when the session knows it. */
  workspace?: string;
  /** Runs the change; the dialog closes once it settles, and a refusal shows in the member's row. */
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const [running, setRunning] = useState(false);
  // A second press can land before the re-render that disables the button.
  const started = useRef(false);
  async function confirm() {
    if (started.current) return;
    started.current = true;
    setRunning(true);
    try {
      await onConfirm();
    } finally {
      onCancel();
    }
  }
  const where = workspace ?? 'this workspace';
  return (
    <Dialog open onClose={running ? undefined : onCancel} aria-labelledby={titleId} aria-describedby={textId} maxWidth="xs" fullWidth>
      <DialogTitle id={titleId} component="h2">
        {action === 'remove' ? `Remove ${username} from ${where}?` : `Reset ${username}'s password?`}
      </DialogTitle>
      <DialogContent>
        <DialogContentText id={textId}>
          {action === 'remove'
            ? `${username} loses their roles in ${where}, and their sessions here end at once. Their account stays: they can still sign in to any other workspace they belong to, and can be added back later.`
            : `Every session of the account ends at once. A temporary password is then shown to you once, to give to ${username}; they choose their own password when they sign in with it.`}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={onCancel} disabled={running}>
          Cancel
        </Button>
        <Button variant="contained" color={action === 'remove' ? 'error' : 'primary'} loading={running} onClick={() => void confirm()}>
          {action === 'remove' ? 'Remove' : 'Reset'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
