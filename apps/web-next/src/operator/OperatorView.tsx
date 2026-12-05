'use client';
// The operator (demo steps 5 and 6) picks the station they work at, which this browser remembers, and
// sees its operations and inbox. They report a released job's cut as its layout planned, then fold the
// part groups whose route folds them. Live on the job's own topic only (an operator's duty).
// Release B: their inbox, where folding acknowledges a revised work order before folding more;
// surplus parts are held, not folded. Tablet-first: large actions that show at once they're running.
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
import { api, data, type Schemas } from '../api/client';
import { InboxPanel } from '../coordination/InboxPanel';
import { useLive } from '../live/live';
import { pickStation, useOperatorStation } from '../operator-station.ts';
import { type Job, jobsQuery, loadLineage, locationsQuery, ordersQuery, releasedSheets, shortId, type StationT, stationsQuery } from '../plant';
import { useAction } from '../shell/action';
import { Columns } from '../shell/Columns';
import { Refusal, Scroll, Section, touchTargets } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';

const releasedJobsKey = ['operator-jobs'];

export function OperatorView() {
  const stations = useQuery(stationsQuery);
  const station = useOperatorStation(stations.data ?? []);
  const [selected, setSelected] = useState<string>();
  const queries = useQueryClient();
  const detailKey = ['job-at-machines', selected ?? null];

  const placed = [
    { order: 0, node: <StationSection stations={stations.data} station={station} />, side: 'left' },
    // Keyed by the station: another station's inbox starts empty and loads its own.
    station && {
      order: 1,
      node: <InboxPanel key={station.id} role="operator" stationId={station.id} onChanged={() => void queries.invalidateQueries({ queryKey: detailKey })} />,
      side: 'right',
    },
    station && { order: 2, node: <JobsSection selected={selected} onSelect={setSelected} />, side: 'left' },
    station && selected && { order: 3, node: <MachinesSection key={selected} jobId={selected} station={station} detailKey={detailKey} />, side: 'left' },
  ].filter((item) => Boolean(item)) as { order: number; node: React.ReactNode; side: 'left' | 'right' }[];

  return (
    <Box sx={touchTargets}>
      <Columns left={placed.filter((item) => item.side === 'left')} right={placed.filter((item) => item.side === 'right')} ratio={[3, 2]} />
    </Box>
  );
}

function StationSection({ stations, station }: { stations: readonly StationT[] | undefined; station: StationT | undefined }) {
  return (
    <Section title="Your station">
      {!stations && <ListSkeleton rows={1} />}
      {stations?.length === 0 && (
        <EmptyState compact title="No stations.">
          This plant has no stations, so there is nothing to report at.
        </EmptyState>
      )}
      {stations && stations.length > 0 && (
        <Stack spacing={1}>
          <TextField
            select
            id="operator-station"
            label="Station"
            value={station?.code ?? ''}
            onChange={(event) => pickStation(event.target.value)}
            sx={{ maxWidth: { sm: 360 } }}
            slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          >
            <option value="" disabled>
              Pick a station
            </option>
            {stations.map((choice) => (
              <option key={choice.id} value={choice.code}>
                {choice.name}
              </option>
            ))}
          </TextField>
          {!station && <Typography color="text.secondary">Pick the station you&apos;re working at to see its work and inbox.</Typography>}
        </Stack>
      )}
    </Section>
  );
}

function JobsSection({ selected, onSelect }: { selected?: string; onSelect: (jobId: string) => void }) {
  const jobs = useQuery({ queryKey: releasedJobsKey, queryFn: async () => (await jobsQuery.queryFn()).filter((job) => job.status === 'released') });
  useLive(['jobs'], [releasedJobsKey]);
  return (
    <Section title="Released jobs">
      {!jobs.data && <ListSkeleton rows={2} />}
      {jobs.data?.length === 0 && (
        <EmptyState compact title="None released yet.">
          A job the planner releases shows here; open it to report its cut or folds.
        </EmptyState>
      )}
      {jobs.data && jobs.data.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(9.5em, 1fr))', gap: 1 }}>
          {jobs.data.map((job) => (
            <Button
              key={job.id}
              variant={job.id === selected ? 'contained' : 'outlined'}
              aria-pressed={job.id === selected}
              onClick={() => onSelect(job.id)}
              sx={{ fontVariantNumeric: 'tabular-nums' }}
            >
              Job {shortId(job.id)}
            </Button>
          ))}
        </Box>
      )}
    </Section>
  );
}

const releasedLayout = (job: Job) => job.candidates.find((candidate) => candidate.id === job.releasedCandidateId)?.layout;

function MachinesSection({ jobId, station, detailKey }: { jobId: string; station: StationT; detailKey: unknown[] }) {
  const queries = useQueryClient();
  const locations = useQuery(locationsQuery);
  /** The selected job, with each of its work orders' part groups (from the orders' lineage). */
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: async () => {
      const job = await data(api.GET('/api/v1/planning/cutting-jobs/{id}', { params: { path: { id: jobId } } }));
      const itemIds = new Set(job.workOrders.map((workOrder) => workOrder.orderItemId));
      const orders = (await ordersQuery.queryFn()).filter((order) => order.items.some((item) => itemIds.has(item.orderItemId)));
      const lineages = await Promise.all(orders.map((order) => loadLineage(order.sourceOrderId, order.sourceSystem)));
      const groups = lineages
        .flatMap((lineage) => lineage.items.flatMap((item) => item.partGroups.map((group) => ({ ...group, sourceLineId: item.sourceLineId }))))
        .filter((group) => job.workOrders.some((workOrder) => workOrder.workOrderId === group.workOrderId));
      return { job, groups };
    },
  });
  useLive([`job:${jobId}`], [detailKey]);
  const action = useAction();
  const [running, setRunning] = useState<string>();
  const performs = (operation: 'cut' | 'fold') => station.operations.includes(operation);

  async function report(key: string, body: Schemas['ReportRequest']) {
    setRunning(key);
    await action.run(() => data(api.POST('/api/v1/production/reports', { body })));
    setRunning(undefined);
    await queries.invalidateQueries({ queryKey: detailKey });
  }

  if (!detail.data) return <ListSkeleton rows={3} />;
  const { job, groups } = detail.data;
  const sheets = releasedSheets(job);
  const scrap = locations.data?.find((location) => location.code === 'scrap')?.id;
  /** A cut group whose route folds it, not folded or split yet, and not surplus. */
  const toFold = (group: (typeof groups)[number]) =>
    group.state === 'cut' &&
    !group.surplus &&
    (job.workOrders.find((workOrder) => workOrder.workOrderId === group.workOrderId)?.route.includes('fold') ?? false) &&
    !groups.some((other) => other.madeFrom === group.partGroupId);
  /** A group a work order revision divided: its pieces belong to the groups it was split into. */
  const wasSplit = (group: { partGroupId: string }) => groups.some((other) => other.madeFrom === group.partGroupId && other.operation === 'split');

  const reportCut = () =>
    sheets &&
    scrap &&
    report('cut', {
      operation: 'cut' as const,
      cuttingJobId: job.id,
      stationId: station.id,
      scrapLocationId: scrap,
      sheetsConsumed: sheets,
      parts: job.workOrders.map((workOrder) => ({ workOrderId: workOrder.workOrderId, quantity: workOrder.quantity })),
      // As planned: one scrap strip for each offcut rectangle the released layout leaves.
      scrapStrips: releasedLayout(job)?.sheets.reduce((strips, sheet) => strips + sheet.waste.length, 0) ?? 0,
    });

  return (
    <Section title={`Job ${shortId(job.id)}`} label={`Job ${shortId(job.id)} at the machines`} level="h3">
      <Scroll>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Work order</TableCell>
              <TableCell align="right">Quantity</TableCell>
              <TableCell>Route</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {job.workOrders.map((workOrder) => (
              <TableRow key={workOrder.workOrderId}>
                <TableCell sx={{ fontWeight: 600 }}>{shortId(workOrder.workOrderId)}</TableCell>
                <TableCell align="right">{workOrder.quantity}</TableCell>
                <TableCell>{workOrder.route.join(' → ')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Scroll>
      {performs('cut') && groups.length === 0 && (
        <Button
          variant="contained"
          size="large"
          loading={running === 'cut'}
          disabled={action.busy}
          onClick={() => void reportCut()}
          sx={{ mt: 1.5, minHeight: 56, width: { xs: '100%', sm: 'auto' } }}
        >
          Report cut ({sheets} sheets)
        </Button>
      )}

      <Typography variant="overline" component="h4" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        Part groups
      </Typography>
      {groups.length === 0 ? (
        <Typography color="text.secondary">Not cut yet.</Typography>
      ) : (
        <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {groups.map((group) => (
            <Stack
              component="li"
              key={group.partGroupId}
              data-state={group.state}
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{
                alignItems: { sm: 'center' },
                px: 1.25,
                py: 1,
                bgcolor: 'background.default',
                borderRadius: 0.5,
                borderLeft: 4,
                borderColor: group.surplus ? 'warning.main' : group.state === 'folded' ? 'success.main' : 'divider',
              }}
            >
              <Typography sx={{ flexGrow: 1 }}>
                <strong>{group.sourceLineId}</strong>: {group.pieces} parts, {group.state}
                {group.surplus ? ' · surplus, held for the planner' : wasSplit(group) ? ' · split by a work order revision' : ''}
              </Typography>
              {performs('fold') && toFold(group) && (
                <Button
                  variant="contained"
                  size="large"
                  loading={running === group.partGroupId}
                  disabled={action.busy}
                  onClick={() => void report(group.partGroupId, { operation: 'fold' as const, partGroupId: group.partGroupId, stationId: station.id, quantity: group.pieces })}
                  sx={{ minHeight: 56, flexShrink: 0 }}
                >
                  Report fold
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
