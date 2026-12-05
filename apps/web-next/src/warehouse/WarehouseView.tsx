'use client';
// The warehouse (demo steps 1, 4 and 6's moves): takes sheets in, issues a released job's reserved
// sheets to the guillotine, and moves stock between locations with two-sided transfers (ADR 0003).
// Tablet-first: the warehouse works it at the racks, so its controls are touch-sized.
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, data } from '../api/client';
import { useLive } from '../live/live';
import { balancesQuery, codeOf, jobsQuery, locationsQuery, type Lot, lotsQuery, releasedSheets, shortId, transfersQuery } from '../plant';
import { useAction } from '../shell/action';
import { Columns } from '../shell/Columns';
import { Refusal, Scroll, Section, touchTargets } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';

const native = { select: { native: true }, inputLabel: { shrink: true } } as const;
/** A short item name: a lot's sheets by their size, or a part group by its id. */
const sheetName = (lot: Lot) => `${lot.material} ${lot.thicknessMm} mm ${lot.widthMm}×${lot.lengthMm}`;

/** On a tablet or phone, one column in the Vue view's order: intake, lots, released jobs, transfers, balances. */
export function WarehouseView() {
  return (
    <Box sx={touchTargets}>
      <Columns
        left={[
          { order: 0, node: <IntakeSection /> },
          { order: 2, node: <ReleasedSection /> },
          { order: 3, node: <TransfersSection /> },
        ]}
        right={[
          { order: 1, node: <LotsSection /> },
          { order: 4, node: <BalancesSection /> },
        ]}
        ratio={[1, 1]}
      />
    </Box>
  );
}

function IntakeSection() {
  const queries = useQueryClient();
  const locations = useQuery(locationsQuery);
  const action = useAction();
  const warehouses = (locations.data ?? []).filter((location) => location.type === 'warehouse');
  const [chosen, setChosen] = useState('');
  const [intake, setIntake] = useState({ sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });
  // The rack shown is the rack used: the first until another is chosen.
  const locationId = chosen || warehouses[0]?.id || '';
  const field = (name: keyof typeof intake, label: string) => (
    <TextField
      label={label}
      type={name === 'material' ? 'text' : 'number'}
      value={intake[name]}
      onChange={(event) => setIntake((current) => ({ ...current, [name]: name === 'material' ? event.target.value : Number(event.target.value) }))}
      slotProps={{ htmlInput: name === 'sheets' ? { min: 1 } : {} }}
    />
  );

  async function recordIntake() {
    await action.run(() => data(api.POST('/api/v1/inventory/lots', { body: { ...intake, locationId } })));
    await queries.invalidateQueries({ queryKey: lotsQuery.queryKey });
  }

  return (
    <Section title="Intake">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' }, gap: 1.5 }}>
        <TextField select label="At" value={locationId} onChange={(event) => setChosen(event.target.value)} slotProps={native}>
          {warehouses.map((location) => (
            <option key={location.id} value={location.id}>
              {location.code}
            </option>
          ))}
        </TextField>
        {field('sheets', 'Sheets')}
        {field('material', 'Material')}
        {field('thicknessMm', 'Thickness (mm)')}
        {field('widthMm', 'Width (mm)')}
        {field('lengthMm', 'Length (mm)')}
      </Box>
      <Button variant="contained" sx={{ mt: 1.5 }} disabled={action.busy || !locationId} onClick={() => void recordIntake()}>
        Record intake
      </Button>
      <Refusal message={action.error} />
    </Section>
  );
}

function LotsSection() {
  const lots = useQuery(lotsQuery);
  const locations = useQuery(locationsQuery);
  useLive(['stock'], [lotsQuery.queryKey]);
  return (
    <Section title="Lots">
      {!lots.data && <ListSkeleton rows={3} />}
      {lots.data?.length === 0 && (
        <EmptyState compact title="No lots yet.">
          Record an intake, and its sheets show here with what is reserved and free.
        </EmptyState>
      )}
      {lots.data && lots.data.length > 0 && (
        <Scroll>
          <Table sx={{ minWidth: 480 }}>
            <TableHead>
              <TableRow>
                <TableCell>Lot</TableCell>
                <TableCell>Sheet</TableCell>
                <TableCell>At</TableCell>
                <TableCell align="right">On hand</TableCell>
                <TableCell align="right">Reserved</TableCell>
                <TableCell align="right">Free</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lots.data.map((lot) => (
                <TableRow key={lot.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{shortId(lot.id)}</TableCell>
                  <TableCell>{sheetName(lot)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{codeOf(locations.data, lot.locationId)}</TableCell>
                  <TableCell align="right">{lot.onHand}</TableCell>
                  <TableCell align="right">{lot.reserved}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {lot.free}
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

const releasedKey = ['released-jobs'];

function ReleasedSection() {
  const queries = useQueryClient();
  const lots = useQuery(lotsQuery);
  const locations = useQuery(locationsQuery);
  // Reservations and issues arrive as StockReserved and StockIssued on `stock`, and releases on
  // `jobs`: the released jobs, with each one's reservation as Inventory has it, reload with them.
  const released = useQuery({
    queryKey: releasedKey,
    queryFn: async () => {
      const summaries = (await jobsQuery.queryFn()).filter((job) => job.status === 'released');
      return Promise.all(
        summaries.map(async (summary) => {
          const job = await data(api.GET('/api/v1/planning/cutting-jobs/{id}', { params: { path: { id: summary.id } } }));
          const reservation =
            job.reservation.status === 'reserved'
              ? await data(api.GET('/api/v1/inventory/reservations/{id}', { params: { path: { id: job.reservation.reservationId } } }))
              : undefined;
          return { ...job, issue: reservation?.state };
        }),
      );
    },
  });
  useLive(['stock', 'jobs'], [releasedKey]);
  const action = useAction();

  /** Demo step 4: a transfer from the lot's rack to the guillotine, then the reservation issued on it. */
  async function issue(job: NonNullable<typeof released.data>[number]) {
    if (job.reservation.status !== 'reserved' || job.issue !== 'active') return;
    const reservationId = job.reservation.reservationId;
    const lot = lots.data?.find((found) => found.id === job.lotId);
    const sheets = releasedSheets(job);
    const guillotine = locations.data?.find((location) => location.code === 'guillotine-in')?.id;
    if (!lot || !sheets || !guillotine) return;
    await action.run(async () => {
      const { transferId } = await data(
        api.POST('/api/v1/ledger/transfers', { body: { itemId: lot.stockItemId, fromLocationId: lot.locationId, toLocationId: guillotine, quantity: sheets } }),
      );
      await data(api.POST('/api/v1/inventory/reservations/{id}/issue', { params: { path: { id: reservationId } }, body: { transferId } }));
    });
    await Promise.all([queries.invalidateQueries({ queryKey: transfersQuery.queryKey }), queries.invalidateQueries({ queryKey: releasedKey })]);
  }

  return (
    <Section title="Released jobs">
      {!released.data && <ListSkeleton rows={2} />}
      {released.data?.length === 0 && (
        <EmptyState compact title="None.">
          When the planner releases a cutting job, its reserved sheets wait here to be issued to the guillotine.
        </EmptyState>
      )}
      {released.data && released.data.length > 0 && (
        <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {released.data.map((job) => (
            <Stack
              component="li"
              key={job.id}
              direction="row"
              spacing={1}
              useFlexGap
              sx={{ alignItems: 'center', flexWrap: 'wrap', px: 1.25, py: 0.75, bgcolor: 'background.default', borderRadius: 0.5 }}
            >
              <Typography variant="body2" sx={{ flex: '1 1 14em' }}>
                <strong>Job {shortId(job.id)}</strong>: {releasedSheets(job)} sheets, reservation {job.issue ?? job.reservation.status}
              </Typography>
              {job.issue === 'active' && (
                <Button variant="contained" disabled={action.busy} onClick={() => void issue(job)}>
                  Issue to guillotine
                </Button>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      <Refusal message={action.error} />
    </Section>
  );
}

function TransfersSection() {
  const queries = useQueryClient();
  const locations = useQuery(locationsQuery);
  const lots = useQuery(lotsQuery);
  const balances = useQuery(balancesQuery);
  const transfers = useQuery(transfersQuery);
  useLive(['stock'], [transfersQuery.queryKey, balancesQuery.queryKey]);
  const action = useAction();
  const [move, setMove] = useState({ itemId: '', fromLocationId: '', toLocationId: '', quantity: 1 });
  const code = (id: string) => codeOf(locations.data, id);

  const lotOf = new Map((lots.data ?? []).map((lot) => [lot.stockItemId, lot]));
  const movable = (balances.data ?? [])
    .filter((balance) => balance.quantity > 0)
    .map((balance) => {
      const lot = lotOf.get(balance.itemId);
      return { ...balance, item: lot ? `${lot.material} ${lot.thicknessMm} mm sheets` : `parts ${shortId(balance.itemId)}` };
    });
  function pickBalance(key: string) {
    const [itemId = '', fromLocationId = ''] = key.split('@');
    const balance = movable.find((found) => found.itemId === itemId && found.locationId === fromLocationId);
    setMove((current) => ({ ...current, itemId, fromLocationId, quantity: balance?.quantity ?? 1 }));
  }
  const reload = () => queries.invalidateQueries({ queryKey: transfersQuery.queryKey });

  async function requestMove() {
    const requested = await action.run(() => data(api.POST('/api/v1/ledger/transfers', { body: move })));
    if (requested) await action.run(() => data(api.POST('/api/v1/ledger/transfers/{id}/dispatch', { params: { path: { id: requested.transferId } } })));
    await reload();
  }
  async function dispatch(id: string) {
    await action.run(() => data(api.POST('/api/v1/ledger/transfers/{id}/dispatch', { params: { path: { id } } })));
    await reload();
  }
  async function receive(id: string, quantity: number) {
    await action.run(() => data(api.POST('/api/v1/ledger/transfers/{id}/receive', { params: { path: { id } }, body: { quantity } })));
    await reload();
  }

  return (
    <Section title="Transfers">
      <Box component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, m: 0, mb: 1.5, minWidth: 0 }}>
        <Box component="legend" sx={{ typography: 'overline', color: 'text.secondary', px: 0.5 }}>
          Move stock
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 3fr) minmax(0, 2fr) 7em auto' }, gap: 1.5, alignItems: 'center' }}>
          <TextField
            select
            label="Stock"
            value={move.itemId ? `${move.itemId}@${move.fromLocationId}` : ''}
            onChange={(event) => pickBalance(event.target.value)}
            slotProps={{ ...native, htmlInput: { 'aria-label': 'Stock to move' } }}
          >
            <option value="">choose</option>
            {movable.map((balance) => (
              <option key={balance.itemId + balance.locationId} value={`${balance.itemId}@${balance.locationId}`}>
                {balance.item} at {code(balance.locationId)} ({balance.quantity})
              </option>
            ))}
          </TextField>
          <TextField
            select
            label="To"
            value={move.toLocationId}
            onChange={(event) => setMove((current) => ({ ...current, toLocationId: event.target.value }))}
            slotProps={{ ...native, htmlInput: { 'aria-label': 'Destination' } }}
          >
            <option value="">choose</option>
            {(locations.data ?? [])
              .filter((location) => location.type !== 'in_transit')
              .map((location) => (
                <option key={location.id} value={location.id}>
                  {location.code}
                </option>
              ))}
          </TextField>
          <TextField
            label="Quantity"
            type="number"
            value={move.quantity}
            onChange={(event) => setMove((current) => ({ ...current, quantity: Number(event.target.value) }))}
            slotProps={{ htmlInput: { min: 1 } }}
          />
          <Button variant="contained" disabled={action.busy || !move.itemId || !move.toLocationId} onClick={() => void requestMove()}>
            Dispatch
          </Button>
        </Box>
      </Box>
      <Refusal message={action.error} />

      {!transfers.data && <ListSkeleton rows={3} />}
      {transfers.data?.length === 0 && (
        <EmptyState compact title="No transfers yet.">
          Issuing a job&apos;s sheets or moving stock above starts one; receive it here when it arrives.
        </EmptyState>
      )}
      {transfers.data && transfers.data.length > 0 && (
        <Scroll>
          <Table sx={{ minWidth: 480 }}>
            <TableHead>
              <TableRow>
                <TableCell>From</TableCell>
                <TableCell>To</TableCell>
                <TableCell align="right">Quantity</TableCell>
                <TableCell>State</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {transfers.data.map((transfer) => (
                <TableRow key={transfer.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{code(transfer.fromLocationId)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{code(transfer.toLocationId)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {transfer.receivedQuantity} / {transfer.quantity}
                  </TableCell>
                  <TableCell>{transfer.state.replace('_', ' ')}</TableCell>
                  <TableCell align="right">
                    {transfer.state === 'requested' && (
                      <Button variant="outlined" disabled={action.busy} onClick={() => void dispatch(transfer.id)}>
                        Dispatch
                      </Button>
                    )}
                    {(transfer.state === 'in_transit' || transfer.state === 'partially_arrived') && (
                      <Button variant="contained" disabled={action.busy} onClick={() => void receive(transfer.id, transfer.quantity - transfer.receivedQuantity)}>
                        Receive
                      </Button>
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

/** Stock on hand by item and location, live on `stock`. */
function BalancesSection() {
  const balances = useQuery(balancesQuery);
  const lots = useQuery(lotsQuery);
  const locations = useQuery(locationsQuery);
  useLive(['stock'], [balancesQuery.queryKey, lotsQuery.queryKey]);
  const lotOf = new Map((lots.data ?? []).map((lot) => [lot.stockItemId, lot]));
  return (
    <Section title="Balances">
      <Refusal message={balances.error?.message} />
      {!balances.data && !balances.error && <ListSkeleton rows={3} />}
      {balances.data?.length === 0 && (
        <EmptyState compact title="No stock yet.">
          What is on hand shows here by item and location, starting with an intake.
        </EmptyState>
      )}
      {balances.data && balances.data.length > 0 && (
        <Scroll>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                <TableCell>Location</TableCell>
                <TableCell align="right">Quantity</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {balances.data.map((row) => {
                const lot = lotOf.get(row.itemId);
                const location = codeOf(locations.data, row.locationId);
                return (
                  <TableRow key={row.itemId + row.locationId} data-location={location}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{lot ? sheetName(lot) : `parts ${shortId(row.itemId)}`}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{location}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {row.quantity} {row.unit}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Scroll>
      )}
    </Section>
  );
}
