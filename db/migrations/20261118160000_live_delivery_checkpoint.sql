-- migrate:up

-- Consumers' checkpoints (ADR 0006, ADR 0013): the last publication_seq each consumer of the
-- outbox has handled. The live-delivery consumer in `events` sends each numbered event to its
-- Socket.IO rooms and advances its row in the same transaction. A transport table, so not
-- workspace data: no row-level security (D13).
CREATE TABLE platform.consumer_checkpoint (
  consumer text PRIMARY KEY CHECK (consumer ~ '^[a-z][a-z-]*$'),
  publication_seq bigint NOT NULL DEFAULT 0 CHECK (publication_seq >= 0)
);

-- Live delivery starts after whatever is already numbered: old events reach a browser through
-- replay, not as a burst of live messages.
INSERT INTO platform.consumer_checkpoint (consumer, publication_seq)
SELECT 'live-delivery', coalesce(max(publication_seq), 0) FROM platform.outbox_event;

GRANT SELECT, UPDATE (publication_seq) ON platform.consumer_checkpoint TO shearpath_events;
GRANT SELECT ON platform.consumer_checkpoint TO shearpath_readonly;

-- migrate:down

DROP TABLE platform.consumer_checkpoint;
