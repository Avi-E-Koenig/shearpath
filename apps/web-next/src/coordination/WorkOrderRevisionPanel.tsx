'use client';
// Release B, Work Order Revision: under the planner's claimed revision exception, the proposed work
// order revision for each changed order item (the new quantity, and the unfolded parts split where
// they lie into what continues and what is held as surplus), and the button that releases it.
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useQuery } from '@tanstack/react-query';
import { api, data, type Schemas } from '../api/client';
import { ApiError } from '../api/problem';
import { useLive } from '../live/live';
import { useAction } from '../shell/action';
import { Refusal } from '../shell/Section';
import { ListSkeleton } from '../shell/states';

type Proposal = Schemas['WorkOrderRevisionProposal'];
type Entry = { orderItemId: string; proposal: Proposal } | { orderItemId: string; refused: string };

export function WorkOrderRevisionPanel({ orderItemIds, onReleased }: { orderItemIds: string[]; onReleased: () => void }) {
  const queryKey = ['work-order-revision-proposals', ...orderItemIds];
  // Each changed item's proposal, or why there is none (a refusal's detail).
  const proposals = useQuery({
    queryKey,
    queryFn: () =>
      Promise.all(
        orderItemIds.map((orderItemId) =>
          data(api.GET('/api/v1/planning/work-order-revisions/proposal', { params: { query: { orderItemId } } })).then(
            (proposal): Entry => ({ orderItemId, proposal }),
            (error: unknown): Entry => ({ orderItemId, refused: error instanceof ApiError ? error.message : String(error) }),
          ),
        ),
      ),
  });
  useLive(['stock'], [queryKey]);
  const action = useAction();

  async function release(proposal: Proposal) {
    const released = await action.run(() =>
      data(api.POST('/api/v1/planning/work-order-revisions', { body: { orderItemId: proposal.orderItemId, quantity: proposal.quantity } })),
    );
    if (released) onReleased();
  }

  if (!proposals.data) return <ListSkeleton rows={1} />;
  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      {proposals.data.map((entry) => (
        <Paper key={entry.orderItemId} data-testid="work-order-revision-proposal" sx={{ p: 1.5, bgcolor: 'background.default' }}>
          {'proposal' in entry ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
              <Typography variant="body2" sx={{ flexGrow: 1 }}>
                Proposed work order revision {entry.proposal.revision}: {entry.proposal.previousQuantity} → {entry.proposal.quantity}. At{' '}
                {entry.proposal.split.locationCode}, split {entry.proposal.split.pieces}: {entry.proposal.split.continuing} continue,{' '}
                {entry.proposal.split.surplus} held as surplus.
              </Typography>
              <Button variant="contained" disabled={action.busy} onClick={() => void release(entry.proposal)} sx={{ flexShrink: 0 }}>
                Release revision {entry.proposal.revision}
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2">No work order revision to propose: {entry.refused}</Typography>
          )}
        </Paper>
      ))}
      <Refusal message={action.error} />
    </Stack>
  );
}
