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
