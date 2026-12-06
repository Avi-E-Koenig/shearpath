'use client';
// One cutting job for the planner, live on its `job:` topic: candidates, live solves, release and
// the reservation that follows it.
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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, data } from '../api/client';
import { useLive } from '../live/live';
import { jobQuery, jobsQuery, shortId } from '../plant';
import { useAction } from '../shell/action';
import { Refusal } from '../shell/Section';
import { ListSkeleton } from '../shell/states';
import { describeMeasurements } from './solve-measurements';

export function JobDetail({ jobId }: { jobId: string }) {
  const queries = useQueryClient();
  const query = jobQuery(jobId);
  const job = useQuery(query);
  useLive([`job:${jobId}`], [query.queryKey]);
  const action = useAction();

  async function act(command: () => Promise<unknown>) {
    await action.run(command);
    await Promise.all([queries.invalidateQueries({ queryKey: query.queryKey }), queries.invalidateQueries({ queryKey: jobsQuery.queryKey })]);
  }
  const id = { params: { path: { id: jobId } } };
  const solve = () => act(() => data(api.POST('/api/v1/planning/cutting-jobs/{id}/solve', { ...id, body: { mode: 'interactive' } })));
  const release = (candidateId: string) => act(() => data(api.POST('/api/v1/planning/cutting-jobs/{id}/release', { ...id, body: { candidateId } })));
  const reserve = () => act(() => data(api.POST('/api/v1/planning/cutting-jobs/{id}/reserve', id)));

  if (!job.data) return <ListSkeleton rows={3} />;
  const current = job.data;
  const draft = current.status === 'draft';
  return (
    <Box component="section" aria-label={`Cutting job ${shortId(jobId)}`} sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
        <Typography variant="h3" sx={{ flexGrow: 1 }}>
          Job {shortId(jobId)} — {current.status}
        </Typography>
        {draft && (
          <Button variant="outlined" disabled={action.busy} onClick={() => void solve()}>
            Solve again
          </Button>
        )}
      </Stack>
      <Refusal message={action.error} />

      <Typography variant="overline" component="h4" color="text.secondary">
        Candidates
      </Typography>
      <Box sx={{ overflowX: 'auto' }}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Source</TableCell>
              <TableCell align="right">Sheets</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {current.candidates.map((candidate) => (
              <TableRow key={candidate.id} data-source={candidate.source}>
                <TableCell>{candidate.source}</TableCell>
                <TableCell align="right">{candidate.sheets}</TableCell>
                <TableCell align="right">
                  {draft ? (
                    <Button variant="contained" disabled={action.busy} onClick={() => void release(candidate.id)}>
                      Release
                    </Button>
                  ) : (
                    current.releasedCandidateId === candidate.id && <Chip color="success" label="released" />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>

      <Typography variant="overline" component="h4" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        Solves
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {current.solves.map((run) => {
          const measured = describeMeasurements(run);
          return (
            <Typography component="li" variant="body2" key={run.id} data-solve={run.id}>
              {run.state}
              {run.stopReason && ` (${run.stopReason})`}
              {run.failure && ` — ${run.failure}`}
              {measured && (
                <Typography component="span" variant="body2" color="text.secondary" data-testid="solve-measurements" sx={{ display: 'block' }}>
                  {measured}
                </Typography>
              )}
            </Typography>
          );
        })}
        {current.solves.length === 0 && (
          <Typography component="li" variant="body2" color="text.secondary">
            none yet
          </Typography>
        )}
      </Box>

      {current.status === 'released' && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1.5 }}>
          <Typography variant="body2">
            Reservation: <strong>{current.reservation.status}</strong>
            {current.reservation.status === 'awaiting' && ` — ${current.reservation.refusal.detail}`}
          </Typography>
          {current.reservation.status === 'awaiting' && (
            <Button variant="outlined" disabled={action.busy} onClick={() => void reserve()}>
              Retry reservation
            </Button>
          )}
        </Stack>
      )}
    </Box>
  );
}
