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
 *   `stock`              every change to lots, reservations, transfers, issues and production
 *                        reports (a cut or fold consumes and makes stock), work order revisions
 *                        (their split divides part groups) and surplus decisions: balances move
 *   `orders`             orders imported, approved or rejected, and order revisions imported or decided
 *   `coordination`       alerts raised and tasks created, claimed or resolved: every role's inbox, each
 *                        filtered to its role over REST
 *   `jobs`               the cutting job list: jobs created or released (a summary's only changes).
 *                        Every role; events before it existed keep their topics.
 *   `job:<cuttingJobId>` one cutting job: created, solves, candidates, release, reservations made
 *                        for it and production. Cancellations and issues carry no cuttingJobId,
 *                        so they reach `stock` only.
 *   `workspace`          the workspace itself: a demo reset retired it (ADR 0015). Every role.
 */
export type LiveTopic = 'stock' | 'orders' | 'coordination' | 'workspace' | 'jobs' | `job:${string}`;

const STOCK = new Set([
  'IntakeRecorded',
  'StockReserved',
  'ReservationCancelled',
  'TransferDispatched',
  'TransferReceived',
  'StockIssued',
  'ProductionReported',
  'WorkOrderRevisionReleased',
  'SurplusDecided',
]);
const ORDERS = new Set(['OrderImported', 'OrderApproved', 'OrderRejected', 'OrderRevisionImported', 'OrderRevisionApproved', 'OrderRevisionRejected']);
const COORDINATION = new Set(['AlertRaised', 'TaskCreated', 'TaskClaimed', 'TaskResolved']);
const WORKSPACE = new Set(['WorkspaceRetired']);
const JOBS = new Set(['CuttingJobCreated', 'LayoutReleased']);
const JOB = new Set([
  'CuttingJobCreated',
  'SolveRequested',
  'SolveFailed',
  'LayoutCandidateReady',
  'LayoutReleased',
  'StockReserved',
  'ProductionReported',
  'WorkOrderRevisionReleased',
]);

/** The topics an event goes to. An event type the lists don't know goes nowhere live. */
export function liveTopics(type: string, payload: Readonly<Record<string, unknown>>): LiveTopic[] {
  const topics: LiveTopic[] = [];
  if (STOCK.has(type)) topics.push('stock');
  if (ORDERS.has(type)) topics.push('orders');
  if (COORDINATION.has(type)) topics.push('coordination');
  if (WORKSPACE.has(type)) topics.push('workspace');
  if (JOBS.has(type)) topics.push('jobs');
  if (JOB.has(type) && typeof payload.cuttingJobId === 'string') topics.push(`job:${payload.cuttingJobId}`);
  return topics;
}

/** The demo roles (ADR 0007). */
export const DemoRole = z.enum(['planner', 'warehouse', 'operator', 'supervisor']);
export type DemoRole = z.infer<typeof DemoRole>;

/**
 * Who acts for each demo role: one fixed fictional person, recorded as the claimant of a task.
 * There are no accounts (ADR 0007); the names are invented and belong to no one.
 */
export const DEMO_PEOPLE: Record<DemoRole, string> = {
  planner: 'Dana',
  warehouse: 'Eli',
  operator: 'Sam',
  supervisor: 'Rina',
};

/**
 * Who does a business action, as history records it (#183): the acting role, and the person. A
 * signed-in person is their account's id and display name; a demo visitor has no user id and is
 * the role's fictional person.
 */
export interface Actor {
  readonly role: DemoRole;
  readonly name: string;
  readonly userId: string | null;
}

/** A demo visitor acting in a role: no user id, and the role's fictional person. */
export const demoActor = <R extends DemoRole>(role: R): Actor & { role: R } => ({ role, name: DEMO_PEOPLE[role], userId: null });

/** How an actor goes into an event: the user id left out for a demo visitor. */
export function actorInEvent<R extends DemoRole>(actor: Actor & { role: R }): { role: R; name: string; userId?: string } {
  return { role: actor.role, name: actor.name, ...(actor.userId !== null && { userId: actor.userId }) };
}

/** Which topics each role may subscribe to: by duty. The gateway also refuses a role the session doesn't hold (ADR 0022). */
const MAY_SUBSCRIBE: Record<DemoRole, { readonly stock: boolean; readonly orders: boolean; readonly jobs: boolean }> = {
  planner: { stock: true, orders: true, jobs: true },
  warehouse: { stock: true, orders: false, jobs: true },
  operator: { stock: false, orders: false, jobs: true },
  supervisor: { stock: true, orders: true, jobs: true },
};

export const LiveTopicName = z.union([
  z.literal('stock'),
  z.literal('orders'),
  z.literal('coordination'),
  z.literal('workspace'),
  z.literal('jobs'),
  z.string().regex(/^job:[0-9a-f-]{36}$/),
]);

export function maySubscribe(role: DemoRole, topic: string): boolean {
  const may = MAY_SUBSCRIBE[role];
  // Every role has an inbox; the REST read filters it to the role.
  if (topic === 'workspace' || topic === 'coordination' || topic === 'jobs') return true;
  if (topic === 'stock') return may.stock;
  if (topic === 'orders') return may.orders;
  return topic.startsWith('job:') && may.jobs;
}

/**
 * `subscribe`, acknowledged with a SubscribeReply. The client sends only this: the gateway itself
 * joins the room, then fixes the boundary, then replays (ADR 0013). `cursor` is the last seq the
 * client applied on this topic. A client with none yet, about to load the topic over REST, leaves it
 * out: the reply is then `requery`, with no replay read. `role` is the role the client acts in; the
 * gateway refuses one the session doesn't hold (ADR 0022).
 */
export const SubscribeRequest = z.object({
  topic: LiveTopicName,
  cursor: z.number().int().nonnegative().optional(),
  role: DemoRole,
});
export type SubscribeRequest = z.infer<typeof SubscribeRequest>;

/** The most events one replay returns; a gap with more events means re-query instead. */
export const MAX_REPLAY = 1000;

export const SubscribeReply = z.discriminatedUnion('outcome', [
  /** Joined: apply `events`, then live events above `boundary`, dropping any at or below the cursor. */
  z.object({ outcome: z.literal('joined'), boundary: z.number().int().nonnegative(), events: z.array(LiveEnvelope) }),
  /** Joined, but the gap is too long to replay: re-query over REST, then continue from `boundary`. */
  z.object({ outcome: z.literal('requery'), boundary: z.number().int().nonnegative() }),
  /**
   * Not joined: the role may not see the topic, the request was malformed, or the replay couldn't
   * be read right now (`unavailable`: subscribe again later).
   */
  z.object({ outcome: z.enum(['forbidden', 'invalid', 'unavailable']) }),
]);
export type SubscribeReply = z.infer<typeof SubscribeReply>;

/** `unsubscribe`, acknowledged with an UnsubscribeReply: leave the topic's room. */
export const UnsubscribeRequest = z.object({ topic: LiveTopicName });
export type UnsubscribeRequest = z.infer<typeof UnsubscribeRequest>;

export const UnsubscribeReply = z.object({ outcome: z.enum(['left', 'invalid']) });
export type UnsubscribeReply = z.infer<typeof UnsubscribeReply>;

/**
 * Why the gateway refused a connection, as the connect_error's message. `live-unavailable` is
 * passing (the replica isn't listening yet, or is shutting down): the client connects again after
 * a backoff. The workspace refusals need the client to join a workspace first; `session-required`
 * (no live session, out of demo mode) needs the person to sign in; `password-change-required` and
 * `workspace-choice-required` need them to change a temporary password or pick a workspace first.
 */
export const LiveRefusal = z.enum([
  'session-required',
  'password-change-required',
  'workspace-choice-required',
  'workspace-required',
  'workspace-retired',
  'live-unavailable',
]);
export type LiveRefusal = z.infer<typeof LiveRefusal>;
