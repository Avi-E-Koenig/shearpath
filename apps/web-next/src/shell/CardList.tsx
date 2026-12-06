'use client';
// A list as cards on a phone (#254): below `sm`, the wide lists (open tasks, balances, transfers)
// show each row as a card of labelled fields with its actions as buttons, so nothing scrolls sideways.
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import type { Theme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import type { HTMLAttributes, ReactNode } from 'react';

/**
 * Whether the screen is a phone's, below `sm`. The lists render only once their data has loaded,
 * in the browser, so it's read at once rather than after a first render as a desktop.
 */
export function usePhone(): boolean {
  return useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'), { noSsr: true });
}

/** The cards, a list named `name`. */
export function CardList({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Stack component="ul" aria-label={name} spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {children}
    </Stack>
  );
}

/** One row as a card: its fields, each with its label, then its actions. */
export function FieldCard({
  fields,
  actions,
  ...rest
}: {
  fields: readonly (readonly [label: string, value: ReactNode])[];
  actions?: ReactNode;
} & HTMLAttributes<HTMLLIElement>) {
  return (
    <Paper component="li" {...rest} sx={{ px: 1.5, py: 1, bgcolor: 'background.default', fontVariantNumeric: 'tabular-nums', minWidth: 0 }}>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5, rowGap: 0.5, alignItems: 'center', m: 0 }}>
        {fields.map(([label, value]) => (
          <Box key={label} sx={{ display: 'contents' }}>
            <Box component="dt" sx={{ typography: 'overline', lineHeight: 1.6, color: 'text.secondary' }}>
              {label}
            </Box>
            <Box component="dd" sx={{ m: 0, typography: 'body2', overflowWrap: 'anywhere' }}>
              {value}
            </Box>
          </Box>
        ))}
      </Box>
      {actions && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ justifyContent: 'flex-end', flexWrap: 'wrap', mt: 1, '&:empty': { display: 'none' } }}>
          {actions}
        </Stack>
      )}
    </Paper>
  );
}
