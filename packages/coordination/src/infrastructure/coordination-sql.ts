import { json, sql, type WorkspaceTx } from '@shearpath/platform';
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
