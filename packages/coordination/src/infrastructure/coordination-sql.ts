import type { Actor } from '@shearpath/contracts';
import { json, sql, Timestamp, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';

// Coordination's SQL (ADR 0018): alerts. Rows parsed with zod; workspace_id comes from the
// transaction's workspace.

export type Role = 'planner' | 'warehouse' | 'operator' | 'supervisor';
export type AlertKind = 'order-revision-pending';

export interface NewAlert {
  readonly role: Role;
  readonly stationId?: string;
  readonly kind: AlertKind;
  readonly subject: { readonly type: 'order'; readonly id: string };
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export async function insertNotification(tx: WorkspaceTx, alert: NewAlert): Promise<string> {
  const rows = await tx.query(sql`
    insert into coordination.notification (role, station_id, kind, subject_type, subject_id, message, details)
    values (${alert.role}, ${alert.stationId ?? null}, ${alert.kind}, ${alert.subject.type}, ${alert.subject.id},
            ${alert.message}, ${json(alert.details)}::jsonb)
    returning id
  `);
  return z.object({ id: z.uuid() }).parse(rows[0]).id;
}

const AlertRow = z.object({
  id: z.uuid(),
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']),
  stationId: z
    .uuid()
    .nullable()
    .transform((value) => value ?? undefined),
  kind: z.enum(['order-revision-pending']),
  subject: z.object({ type: z.literal('order'), id: z.uuid() }),
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
  raisedAt: z.coerce.date().transform((date) => date.toISOString()),
});
export type Alert = z.infer<typeof AlertRow>;

/**
 * A role's alerts, newest first: those for the role everywhere, and with a station named, those for
 * that station too. Without a station, every alert of the role, whatever station it is for.
 */
export async function selectAlerts(tx: WorkspaceTx, filter: { role: Role; stationId?: string }): Promise<Alert[]> {
  const rows = await tx.query(sql`
    select id, role, station_id as "stationId", kind, json_build_object('type', subject_type, 'id', subject_id) as subject,
           message, details, raised_at as "raisedAt"
    from coordination.notification
    where role = ${filter.role}
      and (${filter.stationId ?? null}::uuid is null or station_id is null or station_id = ${filter.stationId ?? null})
    order by raised_at desc, id
  `);
  return z.array(AlertRow).parse(rows);
}

export type TaskKind = 'order-revision-exception' | 'revision-acknowledgment' | 'surplus-decision';
export interface Subject {
  readonly type: 'order' | 'work_order' | 'part_group';
  readonly id: string;
}
export type TaskState = 'open' | 'claimed' | 'resolved';

export interface NewTask {
  readonly role: Role;
  readonly stationId?: string;
  readonly kind: TaskKind;
  readonly subject: Subject;
  readonly title: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/** A new open task; undefined if one of its kind is already unresolved for the subject. */
export async function insertTask(tx: WorkspaceTx, task: NewTask): Promise<string | undefined> {
  const rows = await tx.query(sql`
    insert into coordination.task (role, station_id, kind, subject_type, subject_id, title, details)
    values (${task.role}, ${task.stationId ?? null}, ${task.kind}, ${task.subject.type}, ${task.subject.id}, ${task.title},
            ${json(task.details)}::jsonb)
    on conflict (workspace_id, kind, subject_type, subject_id) where state <> 'resolved' do nothing
    returning id
  `);
  return rows[0] && z.object({ id: z.uuid() }).parse(rows[0]).id;
}

const absent = <T extends z.ZodType>(schema: T) => schema.nullable().transform((value) => value ?? undefined);
const RoleEnum = z.enum(['planner', 'warehouse', 'operator', 'supervisor']);

const TaskRow = z.object({
  id: z.uuid(),
  role: RoleEnum,
  stationId: absent(z.uuid()),
  kind: z.enum(['order-revision-exception', 'revision-acknowledgment', 'surplus-decision']),
  subject: z.object({ type: z.enum(['order', 'work_order', 'part_group']), id: z.uuid() }),
  title: z.string(),
  details: z.record(z.string(), z.unknown()),
  state: z.enum(['open', 'claimed', 'resolved']),
  createdAt: Timestamp,
  claimedBy: absent(z.object({ role: RoleEnum, name: z.string() })),
  claimedAt: absent(Timestamp),
  resolvedAt: absent(Timestamp),
  resolution: absent(z.string()),
});
export type Task = z.infer<typeof TaskRow>;

/**
 * Tasks, oldest first: one by id; a role's unresolved ones, narrowed to a station like its alerts
 * (those for the station and those for the role everywhere); a subject's unresolved ones; or every
 * unresolved one.
 */
export async function selectTasks(
  tx: WorkspaceTx,
  filter: { taskId: string } | { role: Role; stationId?: string } | { subject: Subject } | { unresolved: true },
): Promise<Task[]> {
  const taskId = 'taskId' in filter ? filter.taskId : null;
  const role = 'role' in filter ? filter.role : null;
  const stationId = 'role' in filter ? (filter.stationId ?? null) : null;
  const subjectType = 'subject' in filter ? filter.subject.type : null;
  const subjectId = 'subject' in filter ? filter.subject.id : null;
  const unresolved = 'unresolved' in filter;
  const rows = await tx.query(sql`
    select id, role, station_id as "stationId", kind, json_build_object('type', subject_type, 'id', subject_id) as subject,
           title, details, state, created_at as "createdAt",
           case when claimed_by_role is not null
                then json_build_object('role', claimed_by_role, 'name', claimed_by_name) end as "claimedBy",
           claimed_at as "claimedAt", resolved_at as "resolvedAt", resolution
    from coordination.task
    where (${taskId}::uuid is null or id = ${taskId})
      and (${role}::text is null or (role = ${role} and state <> 'resolved'
           and (${stationId}::uuid is null or station_id is null or station_id = ${stationId})))
      and (${subjectType}::text is null or (subject_type = ${subjectType} and subject_id = ${subjectId} and state <> 'resolved'))
      and (not ${unresolved}::boolean or state <> 'resolved')
    order by created_at, id
  `);
  return z.array(TaskRow).parse(rows);
}

/** Claims an open task for a person of its role. False if it was no longer open, so of two racing claims one wins. */
export async function markClaimed(tx: WorkspaceTx, taskId: string, claimant: Actor): Promise<boolean> {
  const rows = await tx.query(sql`
    update coordination.task set state = 'claimed', claimed_by_role = ${claimant.role}, claimed_by_name = ${claimant.name},
                                 claimed_by_user_id = ${claimant.userId}, claimed_at = now()
    where id = ${taskId} and state = 'open' and role = ${claimant.role}
    returning id
  `);
  return rows.length === 1;
}

/**
 * Resolves a task claimed by the acting role. False if it wasn't claimed by that role. The claimant's
 * account (#183) is a record beside the claim, not a lock: another holder of the role may finish a
 * task someone else claimed, so a claim can't get stuck with a person who left (#199).
 */
export async function markResolved(tx: WorkspaceTx, taskId: string, by: Actor, resolution: string): Promise<boolean> {
  const rows = await tx.query(sql`
    update coordination.task set state = 'resolved', resolved_at = now(), resolution = ${resolution}
    where id = ${taskId} and state = 'claimed' and claimed_by_role = ${by.role}
    returning id
  `);
  return rows.length === 1;
}
