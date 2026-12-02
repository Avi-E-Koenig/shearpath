import { sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';

// The order timeline's SQL: a read over the outbox (ADR 0006), no table of its own. Events name
// an order only through ids, so the order's ids are gathered from the events first: its items
// (imports), their work orders and cutting jobs (CuttingJobCreated), the part groups made for the
// items (ProductionReported, WorkOrderRevisionReleased) and the tasks about any of these
// (TaskCreated). A cutting job may serve several orders, so only job-level events are matched by
// job; production is matched by the order's items, so another order's fold stays out.

const TimelineEventRow = z.object({
  id: z.coerce.string(), // bigint arrives as text
  type: z.string(),
  schemaVersion: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.coerce.date().transform((date) => date.toISOString()),
});
export type TimelineEvent = z.infer<typeof TimelineEventRow>;

/** Job-level events, matched by the cutting jobs of the order's work orders. */
const JOB_EVENTS = ['CuttingJobCreated', 'SolveRequested', 'SolveFailed', 'LayoutCandidateReady', 'LayoutReleased', 'StockReserved'];

/** Every outbox event about the order, in the order they were recorded. */
export async function selectOrderEvents(tx: WorkspaceTx, orderId: string): Promise<TimelineEvent[]> {
  const rows = await tx.query(sql`
    with items as (
      select distinct i->>'orderItemId' as id
      from platform.outbox_event e, jsonb_array_elements(e.payload->'items') i
      where e.type in ('OrderImported', 'OrderRevisionImported') and e.payload->>'orderId' = ${orderId}::text
    ), work_orders as (
      select w->>'workOrderId' as id, e.payload->>'cuttingJobId' as cutting_job_id
      from platform.outbox_event e, jsonb_array_elements(e.payload->'workOrders') w
      where e.type = 'CuttingJobCreated' and w->>'orderItemId' in (select id from items)
    ), part_groups as (
      select g->>'partGroupId' as id
      from platform.outbox_event e, jsonb_array_elements(e.payload->'partGroups') g
      where e.type = 'ProductionReported' and g->>'orderItemId' in (select id from items)
      union
      select unnest(array[e.payload#>>'{split,continuing,partGroupId}', e.payload#>>'{split,surplus,partGroupId}'])
      from platform.outbox_event e
      where e.type = 'WorkOrderRevisionReleased' and e.payload->>'orderItemId' in (select id from items)
    ), subjects as (
      select ${orderId}::text as id union select id from work_orders union select id from part_groups
    ), tasks as (
      select e.payload->>'taskId' as id
      from platform.outbox_event e
      where e.type = 'TaskCreated' and e.payload#>>'{subject,id}' in (select id from subjects)
    )
    select e.id, e.type, e.schema_version as "schemaVersion", e.payload, e.occurred_at as "occurredAt"
    from platform.outbox_event e
    where e.payload->>'orderId' = ${orderId}::text
       or e.payload->>'orderItemId' in (select id from items)
       or (e.type = any(${JOB_EVENTS}::text[]) and e.payload->>'cuttingJobId' in (select cutting_job_id from work_orders))
       or (e.type = 'ProductionReported'
           and exists (select 1 from jsonb_array_elements(e.payload->'partGroups') g where g->>'orderItemId' in (select id from items)))
       or e.payload#>>'{subject,id}' in (select id from subjects)
       or e.payload->>'taskId' in (select id from tasks)
    order by e.id
  `);
  return z.array(TimelineEventRow).parse(rows);
}
