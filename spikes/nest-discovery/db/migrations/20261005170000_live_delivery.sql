-- migrate:up

SET LOCAL ROLE shearpath_migrator;

-- Each consumer's place in publication order (ADR 0006). Not workspace data: one row per consumer.
CREATE TABLE platform.consumer_checkpoint (
  consumer text PRIMARY KEY,
  publication_seq bigint NOT NULL DEFAULT 0
);
GRANT SELECT, INSERT, UPDATE ON platform.consumer_checkpoint TO shearpath_events;
GRANT SELECT ON platform.consumer_checkpoint TO shearpath_readonly;
INSERT INTO platform.consumer_checkpoint (consumer) VALUES ('live-delivery');

-- Socket.IO's postgres adapter and emitter park payloads over 8 kB here, and the adapter deletes
-- old ones every 30 s. Transport scratch space, not workspace data, so no row-level security.
CREATE TABLE platform.socket_io_attachments (
  id bigserial UNIQUE,
  created_at timestamptz DEFAULT now(),
  payload bytea
);
GRANT SELECT, INSERT, DELETE ON platform.socket_io_attachments TO shearpath_app, shearpath_events;
GRANT USAGE ON SEQUENCE platform.socket_io_attachments_id_seq TO shearpath_app, shearpath_events;
-- deploy:check dumps the schema as shearpath_readonly, and pg_dump locks every table it dumps.
GRANT SELECT ON platform.socket_io_attachments TO shearpath_readonly;

-- Replay on subscribe reads the workspace's numbered events; RLS limits it to that workspace.
GRANT SELECT ON platform.outbox_event TO shearpath_app;

RESET ROLE;

-- migrate:down
-- Loses data: the consumers' checkpoints. Live delivery would resend from the start.

SET LOCAL ROLE shearpath_migrator;
REVOKE SELECT ON platform.outbox_event FROM shearpath_app;
DROP TABLE platform.socket_io_attachments;
DROP TABLE platform.consumer_checkpoint;
RESET ROLE;
