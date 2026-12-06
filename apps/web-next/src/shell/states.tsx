// Loading, empty and unreachable states (#208, #263): a skeleton in the shape of what's coming, so
// the screen doesn't jump; an empty list that says what would appear there and how it gets there;
// and, when the server can't be reached, an error with a Retry in place of an endless skeleton.
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

/** A view's placeholder while its data loads: a title and `rows` table-like lines. */
export function ViewSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Stack spacing={1} aria-busy="true" aria-label="Loading">
      <Skeleton variant="text" width="30%" height={32} />
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={row} variant="rounded" height={28} />
      ))}
    </Stack>
  );
}

/** A list's placeholder while it loads: `rows` table-like lines. */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Stack spacing={0.5} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={row} variant="rounded" height={26} />
      ))}
    </Stack>
  );
}

/**
 * An empty list or view: what would show here, and how it gets here. `compact` for a list inside a
 * section: no icon, less room.
 */
export function EmptyState({ title, children, icon, compact }: { title: string; children: ReactNode; icon?: ReactNode; compact?: boolean }) {
  return (
    <Paper variant="outlined" sx={{ p: compact ? 1.5 : 4, textAlign: 'center', borderStyle: 'dashed', bgcolor: 'transparent' }}>
      <Stack spacing={compact ? 0.5 : 1} sx={{ alignItems: 'center' }}>
        {!compact && (icon ?? <InboxOutlinedIcon color="disabled" fontSize="large" />)}
        <Typography variant={compact ? 'body1' : 'h3'} component="p" sx={compact ? { fontWeight: 600 } : undefined}>
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 520 }}>
          {children}
        </Typography>
      </Stack>
    </Paper>
  );
}

/** The server didn't answer the session request (unreachable, or a 404 or 5xx): say so, with a Retry. */
export function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert
      severity="error"
      sx={{ width: '100%', maxWidth: 520, mx: 'auto' }}
      action={
        <Button color="inherit" size="small" onClick={onRetry}>
          Retry
        </Button>
      }
    >
      The server can&apos;t be reached right now.
    </Alert>
  );
}
