import { type LiveEvent, topicOfEventType } from '@spike/contracts';
import type { NumberedEvent } from '@spike/platform';

/** The envelope for a numbered outbox event, or nothing if its type has no live topic. */
export function toLiveEvent(event: NumberedEvent): LiveEvent | undefined {
  const topic = topicOfEventType[event.type];
  return topic && { topic, seq: Number(event.publication_seq), type: event.type, payload: event.payload };
}
