import { event } from '@shearpath/contracts';
import { recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { type Alert, insertNotification, type NewAlert, type Role, selectAlerts, selectTasks, type Task } from '../infrastructure/coordination-sql.ts';

/**
 * Raises an alert (Alert): informs a role, at one station or all of them, with nothing to claim.
 * Called by the command that causes it, in its unit of work, so the alert and its cause commit
 * together and a retried command raises nothing new.
 */
export async function raiseAlert(tx: WorkspaceTx, alert: NewAlert): Promise<string> {
  const notificationId = await insertNotification(tx, alert);
  await recordEvent(
    tx,
    event('AlertRaised', 1, {
      notificationId,
      role: alert.role,
      ...(alert.stationId && { stationId: alert.stationId }),
      kind: alert.kind,
      subject: alert.subject,
    }),
  );
  return notificationId;
}

/**
 * A role's inbox, narrowed to a station when one is named: its tasks still open or claimed, oldest
 * first, and its alerts, newest first.
 */
export async function getInbox(tx: WorkspaceTx, filter: { role: Role; stationId?: string }): Promise<{ tasks: Task[]; alerts: Alert[] }> {
  return { tasks: await selectTasks(tx, filter), alerts: await selectAlerts(tx, filter) };
}
