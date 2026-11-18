import { z } from 'zod';
import type { EventType } from './events.ts';

// The live-update protocol (ADR 0013): the envelope each Socket.IO `live` message carries, and
// which topics each event goes to. Rooms are per workspace and topic; who may join which topic is
// the gateway's check.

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
 *   `job:<cuttingJobId>` one cutting job: created, solves, candidates, release, its reservations and production
 */
export type LiveTopic = 'stock' | 'orders' | `job:${string}`;

const STOCK: readonly EventType[] = ['IntakeRecorded', 'StockReserved', 'ReservationCancelled', 'TransferDispatched', 'TransferReceived', 'StockIssued'];
const ORDERS: readonly EventType[] = ['OrderImported', 'OrderApproved', 'OrderRejected'];

/** The topics an event is sent to. An event type the list doesn't know isn't sent live. */
export function liveTopics(type: string, payload: Readonly<Record<string, unknown>>): LiveTopic[] {
  const topics: LiveTopic[] = [];
  if (STOCK.includes(type as EventType)) topics.push('stock');
  if (ORDERS.includes(type as EventType)) topics.push('orders');
  if (type in JOB_EVENTS && typeof payload.cuttingJobId === 'string') topics.push(`job:${payload.cuttingJobId}`);
  return topics;
}

/** Events about one cutting job, each carrying its cuttingJobId. */
const JOB_EVENTS: Partial<Record<EventType, true>> = {
  CuttingJobCreated: true,
  SolveRequested: true,
  SolveFailed: true,
  LayoutCandidateReady: true,
  LayoutReleased: true,
  StockReserved: true,
  ProductionReported: true,
};
