import { z } from 'zod';

// The live-update protocol (ADR 0013): one typed envelope per event, sent to a workspace-and-topic room.

export const Topic = z.enum(['stock']);
export type Topic = z.infer<typeof Topic>;

/** Which topic each outbox event type is delivered on. */
export const topicOfEventType: Record<string, Topic> = {
  ReservationMade: 'stock',
};
export const eventTypesOf = (topic: Topic) =>
  Object.entries(topicOfEventType)
    .filter(([, t]) => t === topic)
    .map(([type]) => type);

export const roomOf = (workspaceId: string, topic: Topic) => `${workspaceId}:${topic}`;

export const LiveEvent = z.object({
  topic: Topic,
  /** The event's publication_seq: the order, and the client's cursor. */
  seq: z.number().int().positive(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type LiveEvent = z.infer<typeof LiveEvent>;

export const Subscribe = z.object({ topic: Topic, cursor: z.number().int().nonnegative() });
export type Subscribe = z.infer<typeof Subscribe>;

/** The gateway's answer to a subscribe: everything after the cursor up to the boundary. */
export const Replay = z.object({ boundary: z.number().int().nonnegative(), events: z.array(LiveEvent) });
export type Replay = z.infer<typeof Replay>;
