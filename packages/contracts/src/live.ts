import { z } from 'zod';

// The live-update protocol (ADR 0013): the envelope each Socket.IO `live` message carries, and
// which topics each event goes to. Rooms are per workspace and topic; who may join which topic is
// the gateway's check. Commands store each event's topics with it, so this mapping applies to
// events as they are recorded; changing it doesn't change past events.

/** One live message. `seq` is the event's publication number; `version` its payload schema's. */
export const LiveEnvelope = z.object({
  topic: z.string().min(1),
  seq: z.number().int().positive(),
  type: z.string().min(1),
  version: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
});
export type LiveEnvelope = z.infer<typeof LiveEnvelope>;

/**
 * The topics of release A:
 *   `stock`              every change to lots, reservations, transfers and issues: balances move
 *   `orders`             orders imported, approved or rejected
 *   `job:<cuttingJobId>` one cutting job: created, solves, candidates, release, reservations made
 *                        for it and production. Cancellations and issues carry no cuttingJobId,
 *                        so they reach `stock` only.
 */
export type LiveTopic = 'stock' | 'orders' | `job:${string}`;

const STOCK = new Set(['IntakeRecorded', 'StockReserved', 'ReservationCancelled', 'TransferDispatched', 'TransferReceived', 'StockIssued']);
const ORDERS = new Set(['OrderImported', 'OrderApproved', 'OrderRejected']);
const JOB = new Set(['CuttingJobCreated', 'SolveRequested', 'SolveFailed', 'LayoutCandidateReady', 'LayoutReleased', 'StockReserved', 'ProductionReported']);

/** The topics an event goes to. An event type the lists don't know goes nowhere live. */
export function liveTopics(type: string, payload: Readonly<Record<string, unknown>>): LiveTopic[] {
  const topics: LiveTopic[] = [];
  if (STOCK.has(type)) topics.push('stock');
  if (ORDERS.has(type)) topics.push('orders');
  if (JOB.has(type) && typeof payload.cuttingJobId === 'string') topics.push(`job:${payload.cuttingJobId}`);
  return topics;
}

/** The demo roles (ADR 0007). */
export const DemoRole = z.enum(['planner', 'warehouse', 'operator', 'supervisor']);
export type DemoRole = z.infer<typeof DemoRole>;

/** Which topics each role may subscribe to: by duty. Role switching is presentation, not security. */
const MAY_SUBSCRIBE: Record<DemoRole, { readonly stock: boolean; readonly orders: boolean; readonly jobs: boolean }> = {
  planner: { stock: true, orders: true, jobs: true },
  warehouse: { stock: true, orders: false, jobs: true },
  operator: { stock: false, orders: false, jobs: true },
  supervisor: { stock: true, orders: true, jobs: true },
};

export const LiveTopicName = z.union([z.literal('stock'), z.literal('orders'), z.string().regex(/^job:[0-9a-f-]{36}$/)]);

export function maySubscribe(role: DemoRole, topic: string): boolean {
  const may = MAY_SUBSCRIBE[role];
  if (topic === 'stock') return may.stock;
  if (topic === 'orders') return may.orders;
  return topic.startsWith('job:') && may.jobs;
}

/**
 * `subscribe`, acknowledged with a SubscribeReply. The client has already joined nothing: the
 * gateway joins the room, then fixes the boundary, then replays (ADR 0013). `cursor` is the last
 * seq the client applied on this topic, 0 for none.
 */
export const SubscribeRequest = z.object({
  topic: LiveTopicName,
  cursor: z.number().int().nonnegative(),
  role: DemoRole,
});
export type SubscribeRequest = z.infer<typeof SubscribeRequest>;

/** The most events one replay returns; a longer gap means re-query instead. */
export const MAX_REPLAY = 1000;

export const SubscribeReply = z.discriminatedUnion('outcome', [
  /** Joined: apply `events`, then live events above `boundary`, dropping any at or below the cursor. */
  z.object({ outcome: z.literal('joined'), boundary: z.number().int().nonnegative(), events: z.array(LiveEnvelope) }),
  /** Joined, but the gap is too long to replay: re-query over REST, then continue from `boundary`. */
  z.object({ outcome: z.literal('requery'), boundary: z.number().int().nonnegative() }),
  /** Not joined: the role may not see the topic, or the request was malformed. */
  z.object({ outcome: z.enum(['forbidden', 'invalid']) }),
]);
export type SubscribeReply = z.infer<typeof SubscribeReply>;

/** Why the gateway refused a connection, as the connect_error's message. */
export const LiveRefusal = z.enum(['workspace-required', 'workspace-retired', 'live-unavailable']);
export type LiveRefusal = z.infer<typeof LiveRefusal>;
