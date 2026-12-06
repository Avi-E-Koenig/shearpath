'use client';
// The header every screen shares: the product, then who holds the session and the ways out. A demo
// session has no account and no sign-out: it says so instead. Change password is offered in the
// app only; the screens before it (choosing a password, picking a workspace) still allow signing out.
import LockResetIcon from '@mui/icons-material/LockReset';
import LogoutIcon from '@mui/icons-material/Logout';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { type Session, signOut } from '../api/session';

/** A header button's words: beside its icon from tablet width up, its name alone (aria-label) on a phone. */
const label = (text: string) => (
  <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
    {text}
  </Box>
);
/** On a phone, an icon-sized button: the icon, no gap. */
const compact = { minWidth: 0, '& .MuiButton-startIcon': { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } } };

export function AppHeader({ session, inApp = false, children }: { session?: Session | null; inApp?: boolean; children?: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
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
      <Toolbar variant="dense" sx={{ gap: { xs: 1, sm: 2 } }}>
        <Typography component="h1" variant="h6" sx={{ textTransform: 'uppercase' }}>
          Shearpath
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        {session && !session.account && <Chip label="Demo" color="secondary" size="small" />}
        {session?.account && (
          <>
            <Typography data-testid="account" variant="body2" noWrap sx={{ maxWidth: { xs: 140, sm: 'none' } }}>
              {session.account.displayName}
            </Typography>
            {inApp && path !== '/change-password' && (
              <Button
                color="inherit"
                aria-label="Change password"
                startIcon={<LockResetIcon />}
                sx={compact}
                onClick={() => router.push(`/change-password?from=${encodeURIComponent(path)}`)}
              >
                {label('Change password')}
              </Button>
            )}
            <Button color="inherit" variant="outlined" aria-label="Sign out" startIcon={<LogoutIcon />} disabled={leaving} onClick={leave} sx={compact}>
              {label('Sign out')}
            </Button>
          </>
        )}
      </Toolbar>
      {children}
    </AppBar>
  );
}
