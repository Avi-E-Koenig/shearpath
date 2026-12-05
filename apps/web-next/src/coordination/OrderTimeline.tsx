'use client';
// An order's timeline (release B): every step recorded about it, read from its events, each with
// what happened, which role did it and when. Live on the topics its steps arrive on.
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useQuery } from '@tanstack/react-query';
import { api, data } from '../api/client';
import { useLive } from '../live/live';
import { timeOfDay } from '../plant';
import { ListSkeleton } from '../shell/states';

export function OrderTimeline({ orderId }: { orderId: string }) {
  const queryKey = ['timeline', orderId];
  const timeline = useQuery({ queryKey, queryFn: () => data(api.GET('/api/v1/ordering/orders/{id}/timeline', { params: { path: { id: orderId } } })) });
  useLive(['orders', 'coordination', 'stock'], [queryKey]);

  if (timeline.error)
    return (
      <Typography role="alert" color="error" variant="body2">
        {timeline.error.message}
      </Typography>
    );
  if (!timeline.data) return <ListSkeleton rows={2} />;
  return (
    <Box component="ol" aria-label="Order timeline" sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {timeline.data.entries.map((entry) => (
        <Box
          component="li"
          key={entry.id}
          data-type={entry.type}
          data-role={entry.role}
          sx={{ display: 'grid', gridTemplateColumns: { xs: 'auto minmax(0, 1fr)', sm: 'auto 6.5em minmax(0, 1fr)' }, columnGap: 1, py: 0.25, pl: 1, borderLeft: 2, borderColor: 'divider', alignItems: 'baseline' }}
        >
          <Typography component="small" variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {timeOfDay(entry.occurredAt)}
          </Typography>
          <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
            {entry.role}
          </Typography>
          <Typography component="span" variant="body2" sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
            {entry.summary}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
