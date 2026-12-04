import { type Actor, actorInEvent, event } from '@shearpath/contracts';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { insertTask, markClaimed, markResolved, type NewTask, selectTasks, type Subject, type Task } from '../infrastructure/coordination-sql.ts';

/**
 * Raises a task (Task): an action a role must take. Called by the command that causes it, in its
 * unit of work. An unresolved task of the same kind for the same subject is kept instead of a
 * second one, and its id returned.
 */
export async function createTask(tx: WorkspaceTx, task: NewTask): Promise<string> {
  const taskId = await insertTask(tx, task);
  if (!taskId) {
    const existing = (await selectTasks(tx, { subject: task.subject })).find((found) => found.kind === task.kind);
    if (!existing) throw new Error(`an unresolved ${task.kind} task for ${task.subject.id} vanished`);
    return existing.id;
  }
  await recordEvent(
    tx,
    event('TaskCreated', 1, { taskId, role: task.role, ...(task.stationId && { stationId: task.stationId }), kind: task.kind, subject: task.subject }),
  );
  return taskId;
}

async function taskOrRefuse(tx: WorkspaceTx, taskId: string): Promise<Task> {
  const [task] = await selectTasks(tx, { taskId });
  if (!task) throw new DomainRefusal({ status: 404, code: 'task-not-found', detail: 'no such task' });
  return task;
}

/**
 * Claim (Task Claims and Handoff): the role's person takes the task before acting, so two people
 * can't act on it twice. Signed in, that person is the account; in demo mode, the demo role's
 * fictional one (ADR 0007, #183).
 */
export async function claimTask(tx: WorkspaceTx, command: { taskId: string; actor: Actor }): Promise<Task> {
  const claimant = command.actor;
  if (!(await markClaimed(tx, command.taskId, claimant))) {
    const task = await taskOrRefuse(tx, command.taskId);
    if (task.role !== claimant.role) {
      throw new DomainRefusal({ status: 409, code: 'task-not-for-role', detail: `the task is for the ${task.role}` });
    }
    const by = task.claimedBy ? `${task.claimedBy.name} (${task.claimedBy.role})` : 'someone';
    throw new DomainRefusal({ status: 409, code: 'task-already-claimed', detail: `the task was already ${task.state === 'resolved' ? 'resolved' : `claimed by ${by}`}` });
  }
  const task = await taskOrRefuse(tx, command.taskId);
  await recordEvent(tx, event('TaskClaimed', 2, { taskId: task.id, kind: task.kind, claimedBy: actorInEvent(claimant) }));
  return task;
}

/**
 * Resolves a claimed task by doing it: called by the command that does it, in its unit of work.
 * Refused unless the task is claimed in the acting role; any holder of that role may resolve it,
 * whoever claimed it (#199: the claimant's account is recorded, not required).
 */
export async function resolveTask(tx: WorkspaceTx, command: { taskId: string; by: Actor; resolution: string }): Promise<void> {
  if (!(await markResolved(tx, command.taskId, command.by, command.resolution))) {
    const task = await taskOrRefuse(tx, command.taskId);
    if (task.state === 'open') throw new DomainRefusal({ status: 409, code: 'task-not-claimed', detail: 'claim the task before acting on it' });
    if (task.state === 'resolved') throw new DomainRefusal({ status: 409, code: 'task-resolved', detail: 'the task was already resolved' });
    throw new DomainRefusal({
      status: 409,
      code: 'task-claimed-by-another',
      detail: `the task is claimed by ${task.claimedBy!.name} (${task.claimedBy!.role})`,
    });
  }
  const [task] = await selectTasks(tx, { taskId: command.taskId });
  await recordEvent(tx, event('TaskResolved', 1, { taskId: command.taskId, kind: task!.kind, resolution: command.resolution }));
}

/** One task, for its detail view. */
export const getTask = (tx: WorkspaceTx, taskId: string): Promise<Task> => taskOrRefuse(tx, taskId);

/** Every task still open or claimed, for any role, oldest first: what the supervisor watches for stuck work. */
export const listOpenTasks = (tx: WorkspaceTx): Promise<Task[]> => selectTasks(tx, { unresolved: true });

/** A subject's tasks still open or claimed: how a command learns what must happen first. */
export const unresolvedTasksFor = (tx: WorkspaceTx, subject: Subject): Promise<Task[]> => selectTasks(tx, { subject });

/**
 * Acknowledgment (Revision Floor Notification): the station's person confirms they have seen the
 * changed instructions, in one action that claims and resolves the acknowledgment task, recording
 * who and when. Acknowledging again changes nothing.
 */
export async function acknowledgeTask(tx: WorkspaceTx, command: { taskId: string; actor: Actor }): Promise<Task> {
  const task = await taskOrRefuse(tx, command.taskId);
  if (task.kind !== 'revision-acknowledgment') {
    throw new DomainRefusal({ status: 409, code: 'task-not-acknowledgment', detail: 'only changed instructions are acknowledged; claim this task instead' });
  }
  if (task.state === 'resolved') return task;
  if (task.state === 'open') await claimTask(tx, command);
  await resolveTask(tx, { taskId: command.taskId, by: command.actor, resolution: 'acknowledged' });
  return taskOrRefuse(tx, command.taskId);
}
