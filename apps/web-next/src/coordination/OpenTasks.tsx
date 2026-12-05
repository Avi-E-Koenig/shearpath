'use client';
// Every open or claimed task, for every role (release B), with how long it has waited: so the
// supervisor sees who owns each one and whether it's stuck. Nothing escalates. Live on
// `coordination`; the waiting times tick on their own.
import Chip from '@mui/material/Chip';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, data } from '../api/client';
import { useLive } from '../live/live';
import { Refusal, Scroll, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';

const openTasksQuery = { queryKey: ['open-tasks'], queryFn: () => data(api.GET('/api/v1/coordination/tasks')) } as const;

/** How long a task has waited since it was raised: "45 s", "3 min 12 s", "2 h 5 min". */
export function waited(createdAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The time now, a new value each second. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);
  return now;
}

export function OpenTasks() {
  const tasks = useQuery(openTasksQuery);
  useLive(['coordination'], [openTasksQuery.queryKey]);
  const now = useNow();
  return (
    <Section title="Open tasks">
      <Refusal message={tasks.error?.message} />
      {!tasks.data && !tasks.error && <ListSkeleton rows={2} />}
      {tasks.data?.length === 0 && (
        <EmptyState compact title="No open tasks.">
          Tasks every role still has to deal with show here, with who owns each and how long it has waited.
        </EmptyState>
      )}
      {tasks.data && tasks.data.length > 0 && (
        <Scroll>
          <Table sx={{ minWidth: 440 }}>
            <TableHead>
              <TableRow>
                <TableCell>Task</TableCell>
                <TableCell>For</TableCell>
                <TableCell>Owner</TableCell>
                <TableCell align="right">Waiting</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {tasks.data.map((task) => (
                <TableRow key={task.id} data-kind={task.kind} data-state={task.state}>
                  <TableCell>{task.title}</TableCell>
                  <TableCell>{task.role}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {task.claimedBy ? (
                      `${task.claimedBy.name} (claimed)`
                    ) : (
                      <Chip label="unclaimed" color="warning" variant="outlined" />
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {waited(task.createdAt, now)}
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
