// Loading and empty states (#208): a skeleton in the shape of what's coming, so the screen doesn't
// jump, and an empty list that says what would appear there and how it gets there.
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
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

/** An empty list or view: what would show here, and how it gets here. */
export function EmptyState({ title, children, icon }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderStyle: 'dashed', bgcolor: 'transparent' }}>
      <Stack spacing={1} sx={{ alignItems: 'center' }}>
        {icon ?? <InboxOutlinedIcon color="disabled" fontSize="large" />}
        <Typography variant="h3" component="p">
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 520 }}>
          {children}
        </Typography>
      </Stack>
    </Paper>
  );
}
