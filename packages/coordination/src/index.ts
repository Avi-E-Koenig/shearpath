// The Coordination context: alerts and tasks for the role that acts next.
// Its published API: other packages import only what this file exports (ADR 0016).
export { getInbox, raiseAlert } from './application/alerts.ts';
export { acknowledgeTask, claimTask, createTask, getTask, listOpenTasks, resolveTask, unresolvedTasksFor } from './application/tasks.ts';
export {
  type Alert,
  type AlertKind,
  type NewAlert,
  type NewTask,
  type Role,
  type Subject,
  type Task,
  type TaskKind,
  type TaskState,
} from './infrastructure/coordination-sql.ts';
