'use client';
// The supervisor (demo step 7): watches orders, open tasks and stock live, and traces an order from
// its parts, wherever they are now, back to the sheets they came from, with its timeline.
// Desktop-first: usable on a tablet, readable on a phone.
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { OpenTasks } from '../coordination/OpenTasks';
import { OrderTimeline } from '../coordination/OrderTimeline';
import { BalancesSection } from '../ledger/BalancesSection';
import { useLive } from '../live/live';
import { loadLineage, ordersQuery, shortId } from '../plant';
import { useAction } from '../shell/action';
import { Columns } from '../shell/Columns';
import { Refusal, Scroll, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';

type Lineage = Awaited<ReturnType<typeof loadLineage>>;
const statusColor = { pending_approval: 'warning', accepted: 'success', rejected: 'default' } as const;

/** Surplus parts (Output Variance): awaiting the planner, or kept as general stock, out of the order's demand. */
const surplusNote = (group: { surplus: boolean; disposition?: string }) =>
  group.disposition === 'general_stock' ? ', surplus kept as general stock' : group.surplus ? ', surplus awaiting the planner' : '';

/** On a tablet or phone, one column in the Vue view's order: orders, open tasks, the lineage, balances. */
export function SupervisorView() {
  const action = useAction();
  const [lineage, setLineage] = useState<Lineage>();
  async function trace(sourceOrderId: string, sourceSystem: string) {
    setLineage(await action.run(() => loadLineage(sourceOrderId, sourceSystem)));
  }
  return (
    <Columns
      left={[
        { order: 0, node: <OrdersSection onTrace={(order, system) => void trace(order, system)} busy={action.busy} error={action.error} /> },
        ...(lineage ? [{ order: 2, node: <LineageSection lineage={lineage} /> }] : []),
      ]}
      right={[
        { order: 1, node: <OpenTasks /> },
        { order: 3, node: <BalancesSection /> },
      ]}
    />
  );
}

function OrdersSection({ onTrace, busy, error }: { onTrace: (sourceOrderId: string, sourceSystem: string) => void; busy: boolean; error?: string }) {
  const orders = useQuery(ordersQuery);
  useLive(['orders'], [ordersQuery.queryKey]);
  return (
    <Section title="Orders">
      {!orders.data && <ListSkeleton rows={4} />}
      {orders.data?.length === 0 && (
        <EmptyState compact title="No orders yet.">
          Orders the planner imports show here with their status; trace an accepted one back to its sheets.
        </EmptyState>
      )}
      {orders.data && orders.data.length > 0 && (
        <Scroll>
          {/* Narrower cell padding on a phone, so the four columns fit without scrolling. */}
          <Table sx={{ '& .MuiTableCell-root': { px: { xs: 1, sm: 2 } } }}>
            <TableHead>
              <TableRow>
                <TableCell>Order</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Status</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {orders.data.map((order) => (
                <TableRow key={order.id} data-order={order.sourceOrderId}>
                  <TableCell sx={{ fontWeight: 600 }}>{order.sourceOrderId}</TableCell>
                  <TableCell>{order.customer}</TableCell>
                  <TableCell>
                    <Chip label={order.status.replace('_', ' ')} color={statusColor[order.status]} variant={order.status === 'accepted' ? 'outlined' : 'filled'} />
                  </TableCell>
                  <TableCell align="right">
                    {order.status === 'accepted' && (
                      <Button variant="outlined" disabled={busy} sx={{ minWidth: 0, px: { xs: 1, sm: 2 } }} onClick={() => onTrace(order.sourceOrderId, order.sourceSystem)}>
                        Trace
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      )}
      <Refusal message={error} />
    </Section>
  );
}

function LineageSection({ lineage }: { lineage: Lineage }) {
  return (
    <Section title={`Lineage of ${lineage.order.sourceOrderId}`}>
      <Stack spacing={1.5}>
        {lineage.items.map((item) => (
          <Box key={item.orderItemId}>
            <Typography variant="h3" sx={{ mb: 0.5 }}>
              Line {item.sourceLineId} ({item.quantity} ordered)
            </Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { py: 0.25 } }}>
              {item.partGroups.map((group) => (
                <Typography component="li" variant="body2" key={group.partGroupId}>
                  {group.pieces} parts {group.state}
                  {surplusNote(group)},{' '}
                  {group.locations.length
                    ? `at ${group.locations.map((location) => `${location.code} (${location.quantity})`).join(', ')}`
                    : 'used up by the next operation'}
                </Typography>
              ))}
              {item.cuts.map((cut) => (
                <Typography component="li" variant="body2" color="text.secondary" key={cut.runId}>
                  cut from {cut.sheetsConsumed} sheets of lot {shortId(cut.lot.lotId)} ({cut.lot.material} {cut.lot.thicknessMm} mm)
                </Typography>
              ))}
              {item.partGroups.length === 0 && (
                <Typography component="li" variant="body2" color="text.secondary">
                  Nothing made yet.
                </Typography>
              )}
            </Box>
          </Box>
        ))}
        <Box>
          <Typography variant="h3" sx={{ mb: 0.5 }}>
            Timeline
          </Typography>
          <OrderTimeline orderId={lineage.order.orderId} />
        </Box>
      </Stack>
    </Section>
  );
}
