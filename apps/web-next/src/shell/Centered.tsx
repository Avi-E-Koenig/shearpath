import Box from '@mui/material/Box';
import type { ReactNode } from 'react';

/** A focused screen's single panel, centred: sign-in, the password, the workspace picker. */
export function Centered({ children }: { children: ReactNode }) {
  return (
    <Box component="main" sx={{ display: 'flex', justifyContent: 'center', px: 2, py: { xs: 4, sm: 8 } }}>
      {children}
    </Box>
  );
}
