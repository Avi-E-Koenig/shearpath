-- migrate:up

-- Live delivery (ADR 0013). Each outbox event stores the live topics it goes to, worked out when
-- the command records it (liveTopics in contracts), so live delivery and replay read the same
-- topics, and a later change to the mapping doesn't rewrite history. Replay for one topic is an
-- indexed query. Events recorded before this migration get the release A mapping.
ALTER TABLE platform.outbox_event
  ADD COLUMN topics text[] NOT NULL DEFAULT '{}';

-- The migrator owns the table but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY makes even the
-- owner see no rows without a workspace, so the backfill lifts FORCE for its own UPDATE. dbmate
-- runs the migration in one transaction, so no other session ever sees the table unforced;
-- db/test/platform.test.ts checks FORCE is back on.
ALTER TABLE platform.outbox_event NO FORCE ROW LEVEL SECURITY;
UPDATE platform.outbox_event SET topics = array_remove(ARRAY[
  CASE WHEN type IN ('IntakeRecorded', 'StockReserved', 'ReservationCancelled', 'TransferDispatched', 'TransferReceived', 'StockIssued') THEN 'stock' END,
  CASE WHEN type IN ('OrderImported', 'OrderApproved', 'OrderRejected') THEN 'orders' END,
  CASE WHEN type IN ('CuttingJobCreated', 'SolveRequested', 'SolveFailed', 'LayoutCandidateReady', 'LayoutReleased', 'StockReserved', 'ProductionReported')
    AND payload ? 'cuttingJobId' THEN 'job:' || (payload->>'cuttingJobId') END
], NULL);
ALTER TABLE platform.outbox_event FORCE ROW LEVEL SECURITY;

CREATE INDEX outbox_event_topics ON platform.outbox_event USING gin (topics);

-- Consumers' checkpoints (ADR 0006): the last publication_seq each consumer of the outbox has
-- handled. The live-delivery consumer in `events` sends each numbered event to its Socket.IO
-- rooms and advances its row in the same transaction. A transport table, not workspace data, so
-- no row-level security (ADR 0020).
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
-- Loses data: how far live delivery has got. Reapplying starts it after the newest numbered
-- event, so events numbered but not yet sent are never sent live (browsers get them by replay).
-- The stored topics are dropped too; reapplying works them out again from type and payload.

DROP TABLE platform.consumer_checkpoint;
DROP INDEX platform.outbox_event_topics;
ALTER TABLE platform.outbox_event DROP COLUMN topics;
