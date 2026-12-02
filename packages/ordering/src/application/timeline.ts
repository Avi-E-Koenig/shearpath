import { eventSchemas, type EventType, type TimelineEntry } from '@shearpath/contracts';
import { DomainRefusal, type WorkspaceTx } from '@shearpath/platform';
import type { z } from 'zod';
import { selectOrderStatus } from '../infrastructure/orders-sql.ts';
import { selectOrderEvents, type TimelineEvent } from '../infrastructure/timeline-sql.ts';

type Entry = z.infer<typeof TimelineEntry>;
type Role = Entry['role'];
type Payload<T extends EventType> = z.infer<(typeof eventSchemas)[T][keyof (typeof eventSchemas)[T]] & z.ZodType>;

const TASK_KINDS: Record<string, string> = {
  'order-revision-exception': 'revision exception',
  'revision-acknowledgment': 'acknowledgment of changed instructions',
  'surplus-decision': 'surplus decision',
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const withNote = (text: string, note?: string) => (note ? `${text}: “${note}”` : text);
const changes = (items: readonly { quantity: number; previousQuantity: number }[]) =>
  items.map((item) => `${item.previousQuantity} → ${item.quantity}`).join(', ');

/** What the order's history is told from: its items, and the role each task was for (who resolves it). */
interface Story {
  readonly orderItemIds: Set<string>;
  readonly taskRoles: Map<string, Role>;
}

type Told = Pick<Entry, 'role' | 'summary'> | undefined;
type Describers = { [T in EventType]?: (payload: Payload<T>, story: Story) => Told };

/** How each event the timeline tells reads: what happened and which role did it. Other events are left out. */
const DESCRIBE: Describers = {
  OrderImported: (p) => ({ role: 'system', summary: `Order imported from ${p.sourceSystem} (${plural(p.items.length, 'line')})` }),
  OrderRevisionImported: (p) => ({ role: 'system', summary: `Revision ${p.revision} imported from ${p.sourceSystem}: ${changes(p.items)}` }),
  OrderApproved: (p) => ({ role: 'planner', summary: withNote('Order approved', p.note) }),
  OrderRejected: (p) => ({ role: 'planner', summary: withNote('Order rejected', p.note) }),
  OrderRevisionApproved: (p) => ({
    role: 'planner',
    summary: withNote(`Revision ${p.revision} approved${p.inProduction ? ', already in production' : ''}: ${changes(p.items)}`, p.note),
  }),
  OrderRevisionRejected: (p) => ({ role: 'planner', summary: withNote(`Revision ${p.revision} rejected`, p.note) }),
  AlertRaised: (p) => ({ role: 'system', summary: `Alert to the ${p.role}: a revision awaits approval` }),
  TaskCreated: (p, story) => {
    story.taskRoles.set(p.taskId, p.role);
    return { role: 'system', summary: `Task for the ${p.role}: ${TASK_KINDS[p.kind]}` };
  },
  // Acknowledging claims and resolves in one action, so it is told once, as it is resolved.
  TaskClaimed: (p) =>
    p.kind === 'revision-acknowledgment' ? undefined : { role: p.claimedBy.role, summary: `${p.claimedBy.name} claimed the ${TASK_KINDS[p.kind]}` },
  TaskResolved: (p, story) => {
    const role = story.taskRoles.get(p.taskId) ?? 'system';
    if (p.kind === 'revision-acknowledgment') return { role, summary: 'Changed instructions acknowledged' };
    const kind = TASK_KINDS[p.kind]!;
    return { role, summary: `${kind[0]!.toUpperCase()}${kind.slice(1)} resolved: ${p.resolution}` };
  },
  CuttingJobCreated: () => ({ role: 'planner', summary: 'Cutting job set up' }),
  SolveRequested: () => ({ role: 'planner', summary: 'Live solve requested' }),
  SolveFailed: (p) => ({ role: 'system', summary: `Solve failed: ${p.failure}` }),
  LayoutCandidateReady: (p) => ({ role: 'system', summary: `Layout candidate ready (${plural(p.sheets, 'sheet')})` }),
  LayoutReleased: (p) => ({ role: 'planner', summary: `Layout released (${plural(p.sheets, 'sheet')})` }),
  StockReserved: (p) => ({ role: 'planner', summary: `${plural(p.sheets, 'sheet')} reserved` }),
  // A cut may make parts for several orders: only this order's are counted.
  ProductionReported: (p, story) => {
    const pieces = p.partGroups.filter((group) => story.orderItemIds.has(group.orderItemId)).reduce((sum, group) => sum + group.pieces, 0);
    return { role: 'operator', summary: `${p.operation === 'cut' ? 'Cut' : 'Folded'} ${plural(pieces, 'part')}` };
  },
  WorkOrderRevisionReleased: (p) => ({
    role: 'planner',
    summary: `Work order revision ${p.revision} released: ${p.previousQuantity} → ${p.quantity}, ${plural(p.split.surplus.pieces, 'part')} split off as surplus`,
  }),
  SurplusDecided: (p) => ({ role: 'planner', summary: `${plural(p.pieces, 'surplus part')} kept as general stock` }),
};

/** One event as a timeline entry, its payload parsed against its version's schema. */
function describe(event: TimelineEvent, story: Story): Told {
  const schema = (eventSchemas as Record<string, Record<number, z.ZodType>>)[event.type]?.[event.schemaVersion];
  const told = DESCRIBE[event.type as EventType] as ((payload: unknown, story: Story) => Told) | undefined;
  return schema && told ? told(schema.parse(event.payload), story) : undefined;
}

/**
 * The order's timeline: every step recorded about it, from its import through approval, planning,
 * production, revisions and their tasks, each with what happened, which role did it and when. Read
 * from the outbox (ADR 0006), so nothing is kept twice and no step is rewritten.
 */
export async function orderTimeline(tx: WorkspaceTx, orderId: string): Promise<{ orderId: string; entries: Entry[] }> {
  if (!(await selectOrderStatus(tx, orderId))) throw new DomainRefusal({ status: 404, code: 'order-not-found', detail: 'no such order' });
  const events = await selectOrderEvents(tx, orderId);
  const story: Story = { orderItemIds: new Set(), taskRoles: new Map() };
  for (const found of events) {
    if (found.type === 'OrderImported' || found.type === 'OrderRevisionImported') {
      for (const item of (found.payload.items as { orderItemId: string }[]) ?? []) story.orderItemIds.add(item.orderItemId);
    }
  }
  const entries: Entry[] = [];
  for (const found of events) {
    const described = describe(found, story);
    if (described) entries.push({ id: found.id, type: found.type, occurredAt: found.occurredAt, ...described });
  }
  return { orderId, entries };
}
