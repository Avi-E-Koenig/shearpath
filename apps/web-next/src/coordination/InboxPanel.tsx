'use client';
// A role's inbox (release B), live on `coordination`: its tasks still open or claimed, oldest
// first, each claimed by the role's person before anyone acts (changed instructions are
// acknowledged in one action instead); and its alerts, newest first. A claimed revision exception
// shows the work order revision it proposes; a claimed surplus task, the planner's decision. A
// revision exception also opens its order's timeline, to see what happened before claiming it. With
// a station, only that station's entries and those that name none.
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, data, type Schemas } from '../api/client';
import { useLive } from '../live/live';
import { timeOfDay } from '../plant';
import { useAction } from '../shell/action';
import { Refusal, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';
import { OrderTimeline } from './OrderTimeline';
import { WorkOrderRevisionPanel } from './WorkOrderRevisionPanel';

type InboxRole = Schemas['Inbox']['tasks'][number]['role'];
type Task = Schemas['Inbox']['tasks'][number];

/** The order items a revision exception changed (its details, as Ordering recorded them). */
const changedItems = (details: unknown) => ((details as { items?: { orderItemId: string }[] }).items ?? []).map((item) => item.orderItemId);

/** The stripe down an entry's left edge: an alert amber, an open task red, a claimed one green. */
const stripe = (task?: Task) => (!task ? 'warning.main' : task.state === 'claimed' ? 'success.main' : 'error.main');

export function InboxPanel({ role, stationId, onChanged }: { role: InboxRole; stationId?: string; onChanged?: () => void }) {
  const queries = useQueryClient();
  const queryKey = ['inbox', role, stationId ?? null];
  const inbox = useQuery({
    queryKey,
    queryFn: () => data(api.GET('/api/v1/coordination/inbox', { params: { query: { role, ...(stationId ? { stationId } : {}) } } })),
  });
  useLive(['coordination'], [queryKey]);
  const action = useAction();

  const reload = async () => {
    await queries.invalidateQueries({ queryKey });
    onChanged?.();
  };
  async function act(taskId: string, verb: 'claim' | 'acknowledge') {
    const path = verb === 'claim' ? '/api/v1/coordination/tasks/{id}/claim' : '/api/v1/coordination/tasks/{id}/acknowledge';
    await action.run(() => data(api.POST(path, { params: { path: { id: taskId } } })));
    await reload();
  }
  /** The planner keeps a surplus group as general stock (release B's one disposition). */
  async function keepAsGeneralStock(partGroupId: string) {
    await action.run(() =>
      data(api.POST('/api/v1/production/surplus-groups/{id}/decision', { params: { path: { id: partGroupId } }, body: { disposition: 'general_stock' } })),
    );
    await reload();
  }

  const tasks = inbox.data?.tasks ?? [];
  const alerts = inbox.data?.alerts ?? [];
  const failure = inbox.error?.message ?? action.error;
  return (
    <Section title="Inbox">
      <Refusal message={failure} />
      {!inbox.data && !inbox.error && <ListSkeleton rows={2} />}
      {tasks.length + alerts.length > 0 && (
        <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {tasks.map((task) => (
            <Entry key={task.id} task={task} kind={task.kind} label="Task" text={task.title} at={task.createdAt}>
              {task.claimedBy ? (
                <Typography component="em" variant="body2" color="text.secondary">
                  claimed by {task.claimedBy.name} ({task.claimedBy.role})
                </Typography>
              ) : task.kind === 'revision-acknowledgment' ? (
                <Button variant="contained" disabled={action.busy} onClick={() => void act(task.id, 'acknowledge')}>
                  Acknowledge
                </Button>
              ) : (
                <Button variant="outlined" disabled={action.busy} onClick={() => void act(task.id, 'claim')}>
                  Claim
                </Button>
              )}
              {task.kind === 'surplus-decision' && task.state === 'claimed' && (
                <Button variant="contained" disabled={action.busy} onClick={() => void keepAsGeneralStock(task.subject.id)}>
                  Keep as general stock
                </Button>
              )}
              {task.kind === 'order-revision-exception' && task.state === 'claimed' && (
                <Box sx={{ flexBasis: '100%' }}>
                  <WorkOrderRevisionPanel orderItemIds={changedItems(task.details)} onReleased={() => void reload()} />
                </Box>
              )}
              {task.kind === 'order-revision-exception' && <TimelineDetails orderId={task.subject.id} />}
            </Entry>
          ))}
          {alerts.map((alert) => (
            <Entry key={alert.id} kind={alert.kind} label="Alert" text={alert.message} at={alert.raisedAt} />
          ))}
        </Stack>
      )}
      {inbox.data && tasks.length + alerts.length === 0 && (
        <EmptyState compact title="Nothing for you right now.">
          Tasks and alerts for your role land here as they happen.
        </EmptyState>
      )}
    </Section>
  );
}

/** One task or alert: a stripe by state, what it is, when, and what can be done about it. */
function Entry({ task, kind, label, text, at, children }: { task?: Task; kind: string; label: string; text: string; at: string; children?: ReactNode }) {
  const urgent = task?.kind === 'revision-acknowledgment';
  return (
    <Box
      component="li"
      className={task ? 'task' : 'alert'}
      data-kind={kind}
      data-state={task?.state}
      sx={{
        borderLeft: urgent ? 8 : 4,
        borderColor: stripe(task),
        // Changed instructions stand out on a pale amber, as in the Vue inbox.
        bgcolor: urgent ? 'rgba(232, 163, 23, 0.16)' : 'background.default',
        fontWeight: urgent ? 600 : undefined,
        borderRadius: 0.5,
        px: 1.25,
        py: 0.75,
      }}
    >
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ flex: '1 1 16em', fontWeight: 'inherit' }}>
          <strong>{label}</strong> · {text}{' '}
          <Typography component="small" variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {timeOfDay(at)}
          </Typography>
        </Typography>
        {children}
      </Stack>
    </Box>
  );
}

/** A revision exception's order timeline, loaded when opened. */
function TimelineDetails({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Box
      component="details"
      className="order-timeline"
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
      sx={{ flexBasis: '100%', '& > summary': { cursor: 'pointer', color: 'primary.main', fontWeight: 600, fontSize: '0.85rem' } }}
    >
      <summary>Order timeline</summary>
      {open && (
        <Box sx={{ mt: 0.75 }}>
          <OrderTimeline orderId={orderId} />
        </Box>
      )}
    </Box>
  );
}
