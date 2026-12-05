'use client';
// The planner (demo steps 2 and 3): imports and decides orders, then plans a cutting job for the
// accepted items from one lot, solves it again if they like, and releases a candidate. Release B:
// their inbox, and the upstream system's revised O-101 once the cut is reported.
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, data } from '../api/client';
import { InboxPanel } from '../coordination/InboxPanel';
import { useLive } from '../live/live';
import { jobsQuery, loadLineage, lotsQuery, type Order, ordersQuery, profilesQuery, shortId } from '../plant';
import { useAction } from '../shell/action';
import { Refusal, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';
import { JobDetail } from './JobDetail';

type Route = '' | 'cut' | 'cut-fold';

const itemsText = (order: Order) => order.items.map((item) => `${item.widthMm}×${item.lengthMm} × ${item.quantity}`).join(', ');
const pendingText = (order: Order) =>
  order.pendingRevision &&
  `revision ${order.pendingRevision.revision} pending: ${order.pendingRevision.items.map((item) => `${item.previousQuantity} → ${item.quantity}`).join(', ')}`;
const statusColor = { pending_approval: 'warning', accepted: 'success', rejected: 'default' } as const;

/**
 * The view's sections: one column on a tablet or phone (the inbox first), two on a desktop. Each
 * column is `display: contents` below `lg`, so its sections take their place in the one column.
 */
export function PlannerView() {
  const [selected, setSelected] = useState<string>();
  const column = { display: { xs: 'contents', lg: 'flex' }, flexDirection: 'column', gap: 2, minWidth: 0, '& > *': { minWidth: 0 } } as const;
  return (
    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, gap: 2, alignItems: { xs: 'stretch', lg: 'flex-start' } }}>
      <Box sx={{ ...column, flex: { lg: '7 1 0' } }}>
        <Box sx={{ order: 1 }}>
          <OrdersSection />
        </Box>
        <Box sx={{ order: 2 }}>
          <PlanSection onCreated={setSelected} />
        </Box>
      </Box>
      <Box sx={{ ...column, flex: { lg: '5 1 0' } }}>
        <Box sx={{ order: 0 }}>
          <InboxPanel role="planner" />
        </Box>
        <Box sx={{ order: 3 }}>
          <JobsSection selected={selected} onSelect={setSelected} />
        </Box>
      </Box>
    </Box>
  );
}

/** A table that scrolls sideways on a narrow screen rather than squeezing its columns. */
function Scroll({ children }: { children: ReactNode }) {
  return <Box sx={{ overflowX: 'auto' }}>{children}</Box>;
}

function OrdersSection() {
  const queries = useQueryClient();
  const orders = useQuery(ordersQuery);
  useLive(['orders'], [ordersQuery.queryKey]);
  const action = useAction();
  const reload = () => queries.invalidateQueries({ queryKey: ordersQuery.queryKey });

  /** The latest demo run's O-101: the order the Mid-Production Change Story revises. */
  const panelsOrder = (orders.data ?? []).filter((order) => order.sourceOrderId.startsWith('O-101-')).at(-1);
  /** Whether O-101's cut is reported: its panels exist, so the change arrives mid-production. */
  const panelsCutKey = ['panels-cut', panelsOrder?.id ?? null];
  const panelsCut = useQuery({
    queryKey: panelsCutKey,
    enabled: Boolean(panelsOrder),
    queryFn: async () => {
      // Before it's planned, an order has no lineage to read: not cut yet.
      const lineage = await loadLineage(panelsOrder!.sourceOrderId, panelsOrder!.sourceSystem).catch(() => undefined);
      return Boolean(lineage?.items.some((item) => item.partGroups.length > 0));
    },
  });
  useLive(['stock', 'orders'], [panelsCutKey]);
  // Once per demo run: while O-101 is still at its first revision (a rejected revision leaves it there).
  const canSendRevision = Boolean(panelsCut.data && panelsOrder?.sourceRevision === '1' && !panelsOrder.pendingRevision);

  /** The two-order scenario's orders, with fresh upstream ids so the demo can run again. */
  async function importDemoOrders() {
    const run = Date.now().toString(36).toUpperCase();
    const order = (name: string, width: number, quantity: number) => ({
      sourceOrderId: `${name}-${run}`,
      sourceRevision: '1',
      customer: 'Fictional Fabrication Ltd',
      items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm' as const, quantity, rotationAllowed: true }],
    });
    await action.run(() =>
      data(api.POST('/api/v1/ordering/imports', { body: { sourceSystem: 'fictional-erp', orders: [order('O-101', 500, 8), order('O-102', 300, 6)] } })),
    );
    await reload();
  }

  /** The fictional upstream system sends O-101 revision 2: the customer now needs 6 panels, not 8. */
  async function sendRevision(order: Order) {
    const revision = {
      sourceOrderId: order.sourceOrderId,
      sourceRevision: String(Number(order.sourceRevision) + 1),
      customer: order.customer,
      items: order.items.map((item) => ({
        sourceLineId: item.sourceLineId,
        material: item.material,
        thickness: item.thicknessMm,
        width: item.widthMm,
        length: item.lengthMm,
        unit: 'mm' as const,
        quantity: 6,
        rotationAllowed: item.rotationAllowed,
      })),
    };
    await action.run(() => data(api.POST('/api/v1/ordering/imports', { body: { sourceSystem: order.sourceSystem, orders: [revision] } })));
    await reload();
  }

  async function decide(orderId: string, decision: 'approve' | 'reject') {
    const path = decision === 'approve' ? '/api/v1/ordering/orders/{id}/approve' : '/api/v1/ordering/orders/{id}/reject';
    await action.run(() => data(api.POST(path, { params: { path: { id: orderId } }, body: {} })));
    await reload();
  }

  async function decideRevision(order: Order, decision: 'approve' | 'reject') {
    const path = decision === 'approve' ? '/api/v1/ordering/orders/{id}/revisions/{revision}/approve' : '/api/v1/ordering/orders/{id}/revisions/{revision}/reject';
    await action.run(() => data(api.POST(path, { params: { path: { id: order.id, revision: order.pendingRevision!.revision } }, body: {} })));
    await reload();
  }

  return (
    <Section
      title="Orders"
      actions={
        <>
          <Button variant="contained" disabled={action.busy} onClick={() => void importDemoOrders()}>
            Import demo orders
          </Button>
          {panelsOrder && (
            <Button
              variant="outlined"
              color="warning"
              disabled={action.busy || !canSendRevision}
              title="Demo control: the fictional upstream system sends a changed order"
              onClick={() => void sendRevision(panelsOrder)}
            >
              Upstream system sends revision (O-101: 8 → 6)
            </Button>
          )}
        </>
      }
    >
      <Refusal message={action.error} />
      {!orders.data && <ListSkeleton rows={4} />}
      {orders.data?.length === 0 && (
        <EmptyState compact title="No orders yet.">
          Orders arrive from the upstream system. In the demo, Import demo orders brings in O-101 and O-102.
        </EmptyState>
      )}
      {orders.data && orders.data.length > 0 && (
        <Scroll>
          <Table sx={{ minWidth: 640 }}>
            <TableHead>
              <TableRow>
                <TableCell>Order</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Items</TableCell>
                <TableCell>Status</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {orders.data.map((order) => (
                <TableRow key={order.id} data-order={order.sourceOrderId}>
                  <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{order.sourceOrderId}</TableCell>
                  <TableCell>{order.customer}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{itemsText(order)}</TableCell>
                  <TableCell>
                    <Chip label={order.status.replace('_', ' ')} color={statusColor[order.status]} variant={order.status === 'accepted' ? 'outlined' : 'filled'} />
                    {order.pendingRevision && (
                      <>
                        {' · '}
                        <Box component="span" data-testid="pending-revision" sx={{ color: 'warning.dark', fontWeight: 600 }}>
                          {pendingText(order)}
                        </Box>
                      </>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {order.status === 'pending_approval' && (
                      <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end' }}>
                        <Button variant="contained" disabled={action.busy} onClick={() => void decide(order.id, 'approve')}>
                          Approve
                        </Button>
                        <Button color="error" disabled={action.busy} onClick={() => void decide(order.id, 'reject')}>
                          Reject
                        </Button>
                      </Stack>
                    )}
                    {order.pendingRevision && (
                      <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end' }}>
                        <Button variant="contained" disabled={action.busy} onClick={() => void decideRevision(order, 'approve')}>
                          Approve revision
                        </Button>
                        <Button color="error" disabled={action.busy} onClick={() => void decideRevision(order, 'reject')}>
                          Reject revision
                        </Button>
                      </Stack>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      )}
    </Section>
  );
}

function PlanSection({ onCreated }: { onCreated: (jobId: string) => void }) {
  const queries = useQueryClient();
  const orders = useQuery(ordersQuery);
  const lots = useQuery(lotsQuery);
  const profiles = useQuery(profilesQuery);
  useLive(['stock'], [lotsQuery.queryKey]);
  const action = useAction();
  const [lotId, setLotId] = useState('');
  const [chosenProfile, setProfile] = useState('');
  const [routes, setRoutes] = useState<Record<string, Route>>({});
  // The profile shown is the profile used: the first until another is chosen.
  const profileId = chosenProfile || profiles.data?.[0]?.id || '';

  const accepted = (orders.data ?? [])
    .filter((order) => order.status === 'accepted')
    .flatMap((order) => order.items.map((item) => ({ ...item, label: `${order.sourceOrderId} · ${item.widthMm}×${item.lengthMm} × ${item.quantity}` })));

  async function createJob() {
    const items = Object.entries(routes)
      .filter((entry): entry is [string, 'cut' | 'cut-fold'] => Boolean(entry[1]))
      .map(([orderItemId, route]) => ({ orderItemId, route }));
    const created = await action.run(() => data(api.POST('/api/v1/planning/cutting-jobs', { body: { cuttingProfileRevisionId: profileId, lotId, items } })));
    if (created) {
      onCreated(created.cuttingJobId);
      setRoutes({});
    }
    await queries.invalidateQueries({ queryKey: jobsQuery.queryKey });
  }

  const select = { fullWidth: true, slotProps: { select: { native: true }, inputLabel: { shrink: true } } } as const;
  return (
    <Section title="Plan a cutting job">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5 }}>
        <TextField {...select} select label="Lot" value={lotId} onChange={(event) => setLotId(event.target.value)} sx={{ flex: 3 }}>
          <option value="">Choose a lot</option>
          {(lots.data ?? []).map((lot) => (
            <option key={lot.id} value={lot.id}>
              {lot.material} {lot.thicknessMm} mm {lot.widthMm}×{lot.lengthMm} ({lot.free} free)
            </option>
          ))}
        </TextField>
        <TextField {...select} select label="Cutting profile" value={profileId} onChange={(event) => setProfile(event.target.value)} sx={{ flex: 2 }}>
          {(profiles.data ?? []).map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name} r{profile.revision}
            </option>
          ))}
        </TextField>
      </Stack>

      <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        <Box component="legend" sx={{ typography: 'overline', color: 'text.secondary', p: 0 }}>
          Accepted items and their routes
        </Box>
        {!orders.data && <ListSkeleton rows={2} />}
        {orders.data && accepted.length === 0 && (
          <EmptyState compact title="No accepted orders yet.">
            Approve an order above, and its items appear here to route into a job.
          </EmptyState>
        )}
        {accepted.length > 0 && (
          <Scroll>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell>Item</TableCell>
                  <TableCell sx={{ width: 190, minWidth: 160 }}>Route</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {accepted.map((item) => (
                  <TableRow key={item.orderItemId}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.label}</TableCell>
                    <TableCell>
                      <TextField
                        {...select}
                        select
                        value={routes[item.orderItemId] ?? ''}
                        onChange={(event) => setRoutes((current) => ({ ...current, [item.orderItemId]: event.target.value as Route }))}
                        slotProps={{ select: { native: true }, htmlInput: { 'aria-label': item.label } }}
                      >
                        <option value="">not in this job</option>
                        <option value="cut">cut</option>
                        <option value="cut-fold">cut, then fold</option>
                      </TextField>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Scroll>
        )}
      </Box>
      <Button variant="contained" sx={{ mt: 1.5 }} disabled={action.busy || !lotId || !profileId} onClick={() => void createJob()}>
        Create cutting job
      </Button>
      <Refusal message={action.error} />
    </Section>
  );
}

function JobsSection({ selected, onSelect }: { selected?: string; onSelect: (jobId: string) => void }) {
  const jobs = useQuery(jobsQuery);
  useLive(selected ? ['jobs', `job:${selected}`] : ['jobs'], [jobsQuery.queryKey]);
  return (
    <Section title="Cutting jobs">
      {!jobs.data && <ListSkeleton rows={2} />}
      {jobs.data?.length === 0 && (
        <EmptyState compact title="No cutting jobs yet.">
          Plan one from a lot and the accepted items&apos; routes; it appears here with its candidates.
        </EmptyState>
      )}
      {jobs.data && jobs.data.length > 0 && (
        <List dense disablePadding sx={{ maxHeight: 220, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
          {jobs.data.map((job) => (
            <ListItemButton key={job.id} selected={job.id === selected} onClick={() => onSelect(job.id)} divider>
              <ListItemText primary={`Job ${shortId(job.id)} — ${job.status}`} slotProps={{ primary: { sx: { fontVariantNumeric: 'tabular-nums' } } }} />
            </ListItemButton>
          ))}
        </List>
      )}
      {selected && <JobDetail key={selected} jobId={selected} />}
    </Section>
  );
}
