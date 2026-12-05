'use client';
// The header every screen shares: the product, and once there is a session, who holds it and the
// way out. A demo session has no account: it says so instead.
import LogoutIcon from '@mui/icons-material/Logout';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { type Session, signOut } from '../api/session';

export function AppHeader({ session }: { session?: Session }) {
  const [leaving, setLeaving] = useState(false);

  async function leave() {
    setLeaving(true);
    try {
      await signOut();
    } finally {
      // The sign-in page, or a new demo session.
      window.location.assign('/');
    }
  }

  return (
    <AppBar position="sticky">
      <Toolbar variant="dense" sx={{ gap: 2, flexWrap: 'wrap' }}>
        <Typography component="p" variant="h6" sx={{ textTransform: 'uppercase' }}>
          Shearpath
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        {session && !session.account && <Chip label="Demo" color="secondary" size="small" />}
        {session?.account && (
          <>
            <Typography data-testid="account" variant="body2">
              {session.account.displayName}
            </Typography>
            <Button color="inherit" variant="outlined" startIcon={<LogoutIcon />} disabled={leaving} onClick={leave}>
              Sign out
            </Button>
          </>
        )}
      </Toolbar>
    </AppBar>
  );
}
