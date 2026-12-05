'use client';
// The app's second header row: which workspace and which role the screen acts in, and whether the
// api and live updates are reachable. The role switch navigates to that role's view (the route
// picks the acting role); the workspace switch opens a new session there and loads the page afresh,
// and a refused switch says why beside it, leaving the workspace as it was.
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ChangeEvent, useState } from 'react';
import { api, data, type Role } from '../api/client';
import { failureMessage } from '../api/problem';
import { type Session, switchWorkspace } from '../api/session';
import { useLiveStatus } from '../live/live';
import { pathOf, viewRoles } from '../roles';

const selectStyle = { minWidth: 150, '& .MuiNativeSelect-select, & select': { py: 0.75 } };

export function ContextBar({ session, role }: { session: Session; role?: Role }) {
  const router = useRouter();
  const live = useLiveStatus();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => data(api.GET('/api/v1/health')),
    retry: true,
    retryDelay: (failures) => Math.min(1000 * 2 ** failures, 15_000),
  });
  const apiStatus = health.isSuccess ? 'ok' : health.failureCount > 0 ? 'unavailable' : 'checking';
  const roles = viewRoles(session.roles);
  const [switchError, setSwitchError] = useState<string>();
  const [switching, setSwitching] = useState(false);

  async function switchTo(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    setSwitchError(undefined);
    setSwitching(true);
    try {
      await switchWorkspace(event.target.value);
      window.location.reload();
    } catch (failure) {
      // The select stays on the current workspace: its value is the session's.
      setSwitchError(failureMessage(failure, 'switching workspace failed; try again'));
      setSwitching(false);
    }
  }

  return (
    <Toolbar variant="dense" sx={{ bgcolor: 'background.paper', color: 'text.primary', gap: 2, flexWrap: 'wrap', py: 1, borderBottom: 1, borderColor: 'divider' }}>
      {session.account && session.workspaces.length > 1 && (
        <TextField
          select
          label="Workspace"
          value={session.workspaceId ?? ''}
          onChange={switchTo}
          disabled={switching}
          fullWidth={false}
          sx={selectStyle}
          slotProps={{ select: { native: true } }}
        >
          {session.workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </TextField>
      )}
      {switchError && (
        <Typography role="alert" data-testid="switch-error" color="error" variant="body2">
          {switchError}
        </Typography>
      )}
      {roles.length > 0 && role && (
        <TextField
          select
          label="Role"
          value={role}
          onChange={(event) => router.push(pathOf(event.target.value as Role))}
          fullWidth={false}
          sx={selectStyle}
          slotProps={{ select: { native: true } }}
        >
          {roles.map((held) => (
            <option key={held} value={held}>
              {held}
            </option>
          ))}
        </TextField>
      )}
      <Box sx={{ flexGrow: 1 }} />
      <Typography variant="body2" color="text.secondary">
        API: {apiStatus}
        {live.active && (
          <>
            {' · Live: '}
            <Box component="span" data-testid="live-status" sx={{ fontWeight: 600, color: live.status === 'live' ? 'success.main' : 'warning.dark' }}>
              {live.status}
            </Box>
          </>
        )}
        {live.lastSeq > 0 && (
          <>
            {' · last event '}
            <span data-testid="live-seq">#{live.lastSeq}</span>
          </>
        )}
      </Typography>
    </Toolbar>
  );
}
