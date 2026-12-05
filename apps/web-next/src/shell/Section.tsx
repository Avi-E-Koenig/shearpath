// A view's section (#211): a titled panel, a region named by its heading, with its actions beside
// the title.
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { type ReactNode, useId } from 'react';

export function Section({
  title,
  actions,
  children,
  label,
  level = 'h2',
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  /** The region's name when it isn't the title. */
  label?: string;
  level?: 'h2' | 'h3';
}) {
  const id = useId();
  return (
    <Paper component="section" {...(label ? { 'aria-label': label } : { 'aria-labelledby': id })} sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0 }}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 1.5 }}>
        <Typography id={id} variant="h2" component={level} sx={{ flexGrow: 1 }}>
          {title}
        </Typography>
        {actions}
      </Stack>
      {children}
    </Paper>
  );
}

/** A refusal beside the action that met it. */
export function Refusal({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Typography role="alert" color="error" variant="body2" sx={{ mt: 1 }}>
      {message}
    </Typography>
  );
}

/** A table that scrolls sideways on a narrow screen rather than squeezing its columns. */
export function Scroll({ children }: { children: ReactNode }) {
  return <Box sx={{ overflowX: 'auto' }}>{children}</Box>;
}

/**
 * Touch-sized controls for the views used on a tablet at the machines and racks (#212): buttons,
 * inputs and selects at least 44 px tall. Spread into a section's `sx`.
 */
export const touchTargets = {
  '& .MuiButton-root': { minHeight: 44, px: 2 },
  '& .MuiInputBase-root': { minHeight: 44 },
} as const;
