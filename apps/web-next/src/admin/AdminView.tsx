'use client';
// The administrator (#185, ADR 0022): their workspace's members. Create an account with a
// temporary password, add an existing account, change roles, remove, reset a password. Each
// change takes effect at once on the server: the member's sessions it ends are gone.
// Desktop-first: the members across the page, the two forms side by side below.
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import FormLabel from '@mui/material/FormLabel';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, data, type Role, type Schemas } from '../api/client';
import { ApiError } from '../api/problem';
import { useSession } from '../api/session';
import { VIEW_ROLES } from '../roles';
import { isUnexpected, reportFailure } from '../shell/notices';
import { Refusal, Scroll, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';
import { TemporaryPassword } from './TemporaryPassword';

type Member = Schemas['Member'];
const ROLES: readonly Role[] = VIEW_ROLES;
const membersQuery = { queryKey: ['admin-members'], queryFn: () => data(api.GET('/api/v1/admin/members')) } as const;

/** The stable refusals in plain words; others show the server's own detail. */
const PLAIN: Record<string, string> = {
  'last-administrator': 'The workspace must keep an administrator who can sign in. Make someone else an administrator first.',
  'account-in-other-workspaces':
    "This account also belongs to a workspace you don't administer, so you can't reset its password. Only an administrator of all its workspaces can.",
  'own-password-reset': "You can't reset your own password. Use Change password at the top instead.",
  'username-taken': 'That username is taken. Choose another, or add the existing account below.',
  'already-a-member': 'That account is already a member of this workspace.',
  'account-not-found': 'No account has that username. Create it above instead.',
  'member-not-found': 'That person is no longer a member of this workspace.',
};

const status = (member: Member) => (member.disabled ? 'disabled' : member.mustChangePassword ? 'temporary password' : 'active');
const statusColor = { active: 'success', 'temporary password': 'warning', disabled: 'default' } as const;

export function AdminView() {
  const me = useSession().data?.account?.username;
  const queryClient = useQueryClient();
  const members = useQuery(membersQuery);
  const [busy, setBusy] = useState(false);
  /** The last refusal, and where it belongs: a form, or a member's row. */
  const [error, setError] = useState<{ where: string; message: string }>();
  /** The password to show once; gone from the page's state when its dialog closes. */
  const [shown, setShown] = useState<{ username: string; password: string; reason: 'created' | 'reset' }>();

  /** Runs a change; a refusal is shown where it happened. Its result if it was done. */
  async function change<T>(where: string, command: () => Promise<T>): Promise<{ done: true; value: T } | undefined> {
    setBusy(true);
    setError(undefined);
    try {
      return { done: true, value: await command() };
    } catch (failure) {
      if (isUnexpected(failure)) reportFailure(failure);
      else setError({ where, message: PLAIN[(failure as ApiError).code] ?? (failure as ApiError).message });
      return undefined;
    } finally {
      setBusy(false);
      await queryClient.invalidateQueries({ queryKey: membersQuery.queryKey });
    }
  }
  const clearError = () => setError(undefined);
  const refusalAt = (where: string) => (error?.where === where ? error.message : undefined);

  return (
    <Box sx={{ display: 'grid', gap: { xs: 1.5, sm: 2 }, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
      <Box sx={{ gridColumn: { md: '1 / -1' }, minWidth: 0 }}>
        <Section title="Members">
          {members.error && <Refusal message={members.error instanceof ApiError ? (PLAIN[members.error.code] ?? members.error.message) : 'the request failed; try again'} />}
          {!members.data && !members.error && <ListSkeleton rows={3} />}
          {members.data?.members.length === 0 && (
            <EmptyState compact title="No members yet.">
              Create an account below, or add one that already exists.
            </EmptyState>
          )}
          {members.data && members.data.members.length > 0 && (
            <Scroll>
              {/* Narrower cells below md, so the table fits a tablet; a phone scrolls it sideways. */}
              <Table sx={{ '& .MuiTableCell-root': { px: { xs: 1, md: 2 } } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Username</TableCell>
                    <TableCell>Name</TableCell>
                    <TableCell>Roles</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {members.data.members.map((member) => (
                    <MemberRow
                      key={member.accountId}
                      member={member}
                      isMe={member.username === me}
                      busy={busy}
                      refusal={refusalAt(member.accountId)}
                      onStart={clearError}
                      onSaveRoles={async (roles) => {
                        const done = await change(member.accountId, () =>
                          data(api.PUT('/api/v1/admin/members/{accountId}/roles', { params: { path: { accountId: member.accountId } }, body: { roles } })),
                        );
                        // Changing your own roles ends your own session here: the page starts over.
                        if (done && member.username === me) window.location.reload();
                        return Boolean(done);
                      }}
                      onRemove={async () => {
                        const done = await change(member.accountId, () =>
                          data(api.DELETE('/api/v1/admin/members/{accountId}', { params: { path: { accountId: member.accountId } } })),
                        );
                        if (done && member.username === me) window.location.reload();
                      }}
                      onReset={async () => {
                        const done = await change(member.accountId, () =>
                          data(api.POST('/api/v1/admin/members/{accountId}/password-reset', { params: { path: { accountId: member.accountId } } })),
                        );
                        if (done) setShown({ username: member.username, password: done.value.temporaryPassword, reason: 'reset' });
                      }}
                    />
                  ))}
                </TableBody>
              </Table>
            </Scroll>
          )}
        </Section>
      </Box>
      <CreateSection
        busy={busy}
        refusal={refusalAt('create')}
        onCreate={async (body) => {
          const done = await change('create', () => data(api.POST('/api/v1/admin/members', { body })));
          if (done) setShown({ username: done.value.member.username, password: done.value.temporaryPassword, reason: 'created' });
          return Boolean(done);
        }}
      />
      <AddSection
        busy={busy}
        refusal={refusalAt('add')}
        onAdd={async (body) => Boolean(await change('add', () => data(api.POST('/api/v1/admin/members/existing', { body }))))}
      />
      {shown && <TemporaryPassword {...shown} onClose={() => setShown(undefined)} />}
    </Box>
  );
}

/** Checkboxes for the roles, in a fieldset named by `legend`. */
function RolePicker({ legend, roles, onChange }: { legend: string; roles: Role[]; onChange: (roles: Role[]) => void }) {
  return (
    <FormControl component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, px: 1.5, pb: 0.5, minWidth: 0 }}>
      <FormLabel component="legend" sx={{ px: 0.5, fontSize: '0.8rem' }}>
        {legend}
      </FormLabel>
      <FormGroup row sx={{ columnGap: 1 }}>
        {ROLES.map((role) => (
          <FormControlLabel
            key={role}
            label={role}
            sx={{ mr: 0 }}
            control={
              <Checkbox
                size="small"
                checked={roles.includes(role)}
                onChange={(event) => onChange(event.target.checked ? ROLES.filter((r) => r === role || roles.includes(r)) : roles.filter((r) => r !== role))}
              />
            }
          />
        ))}
      </FormGroup>
    </FormControl>
  );
}

function MemberRow({
  member,
  isMe,
  busy,
  refusal,
  onStart,
  onSaveRoles,
  onRemove,
  onReset,
}: {
  member: Member;
  isMe: boolean;
  busy: boolean;
  refusal?: string;
  onStart: () => void;
  onSaveRoles: (roles: Role[]) => Promise<boolean>;
  onRemove: () => Promise<void>;
  onReset: () => Promise<void>;
}) {
  /** The roles chosen so far, while they're being edited. */
  const [editing, setEditing] = useState<Role[]>();
  /** Awaiting a second click to remove or reset. */
  const [confirming, setConfirming] = useState<'remove' | 'reset'>();
  const memberStatus = status(member);
  return (
    <TableRow data-member={member.username} sx={{ verticalAlign: 'top' }}>
      <TableCell sx={{ fontWeight: 600 }}>
        {member.username}
        {isMe && ' (you)'}
      </TableCell>
      <TableCell>{member.displayName}</TableCell>
      <TableCell>{editing ? <RolePicker legend={`Roles of ${member.username}`} roles={editing} onChange={setEditing} /> : member.roles.join(', ')}</TableCell>
      <TableCell>
        <Chip label={memberStatus} color={statusColor[memberStatus]} variant="outlined" />
      </TableCell>
      <TableCell>
        {/* The three actions in a row on a desktop, stacked below md; a confirmation's question wraps above its buttons. */}
        <Stack
          direction={confirming || editing ? 'row' : { xs: 'column', md: 'row' }}
          spacing={1}
          useFlexGap
          sx={{ flexWrap: confirming ? 'wrap' : 'nowrap', alignItems: confirming || editing ? 'center' : { xs: 'stretch', md: 'center' }, justifyContent: 'flex-end', '& .MuiButton-root': { whiteSpace: 'nowrap' } }}
        >
          {editing ? (
            <>
              <Button
                variant="contained"
                disabled={busy || editing.length === 0}
                onClick={async () => {
                  if (await onSaveRoles(editing)) setEditing(undefined);
                }}
              >
                Save roles
              </Button>
              <Button onClick={() => setEditing(undefined)}>Cancel</Button>
            </>
          ) : confirming ? (
            <>
              <Typography variant="body2" sx={{ flexBasis: '100%', textAlign: 'right', minWidth: { xs: 180, md: 260 } }}>
                {confirming === 'remove' ? `Remove ${member.username} from this workspace?` : `Reset ${member.username}'s password? Every session of the account ends.`}
              </Typography>
              <Button
                variant="contained"
                color="error"
                disabled={busy}
                onClick={() => {
                  setConfirming(undefined);
                  void (confirming === 'remove' ? onRemove() : onReset());
                }}
              >
                {confirming === 'remove' ? 'Yes, remove' : 'Yes, reset'}
              </Button>
              <Button onClick={() => setConfirming(undefined)}>Cancel</Button>
            </>
          ) : (
            <>
              <Button variant="outlined" disabled={busy} onClick={() => (setEditing([...member.roles]), setConfirming(undefined), onStart())}>
                Change roles
              </Button>
              <Button variant="outlined" disabled={busy} onClick={() => (setConfirming('reset'), setEditing(undefined), onStart())}>
                Reset password
              </Button>
              <Button variant="outlined" color="error" disabled={busy} onClick={() => (setConfirming('remove'), setEditing(undefined), onStart())}>
                Remove
              </Button>
            </>
          )}
        </Stack>
        <Box sx={{ textAlign: 'right' }}>
          <Refusal message={refusal} />
        </Box>
      </TableCell>
    </TableRow>
  );
}

function CreateSection({ busy, refusal, onCreate }: { busy: boolean; refusal?: string; onCreate: (body: Schemas['CreateMemberRequest']) => Promise<boolean> }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roles, setRoles] = useState<Role[]>([]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onCreate({ username, displayName, roles })) {
      setUsername('');
      setDisplayName('');
      setRoles([]);
    }
  }
  return (
    <Section title="Create an account">
      <Stack component="form" spacing={1.5} onSubmit={(event) => void submit(event)}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField
            label="Username"
            name="new-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            fullWidth
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { required: true, autoComplete: 'off' } }}
          />
          <TextField
            label="Name"
            name="new-display-name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            fullWidth
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { required: true, autoComplete: 'off', maxLength: 100 } }}
          />
        </Stack>
        <RolePicker legend="Roles" roles={roles} onChange={setRoles} />
        <Box>
          <Button type="submit" variant="contained" disabled={busy || roles.length === 0}>
            Create account
          </Button>
          <Refusal message={refusal} />
        </Box>
      </Stack>
    </Section>
  );
}

function AddSection({ busy, refusal, onAdd }: { busy: boolean; refusal?: string; onAdd: (body: Schemas['AddMemberRequest']) => Promise<boolean> }) {
  const [username, setUsername] = useState('');
  const [roles, setRoles] = useState<Role[]>([]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onAdd({ username, roles })) {
      setUsername('');
      setRoles([]);
    }
  }
  return (
    <Section title="Add an existing account">
      <Stack component="form" spacing={1.5} onSubmit={(event) => void submit(event)}>
        <TextField
          label="Username"
          name="existing-username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          fullWidth
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { required: true, autoComplete: 'off' } }}
        />
        <RolePicker legend="Roles" roles={roles} onChange={setRoles} />
        <Box>
          <Button type="submit" variant="contained" disabled={busy || roles.length === 0}>
            Add member
          </Button>
          <Refusal message={refusal} />
        </Box>
      </Stack>
    </Section>
  );
}
