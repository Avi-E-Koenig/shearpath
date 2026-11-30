-- migrate:up

-- The live-update gateway in `api` (ADR 0013). It replays a topic's events from the outbox after
-- a client's cursor, as shearpath_app and in the client's workspace: the outbox's workspace
-- policy limits what it reads.
GRANT SELECT ON platform.outbox_event TO shearpath_app;

-- @socket.io/postgres-adapter's own table: a message too large for one NOTIFY is parked here and
-- the notification carries its id; each api replica deletes rows older than 30 seconds. A
-- transport table, not workspace data, so no row-level security (ADR 0020). Our events never land
-- here: the live sender refuses them instead (ADR 0013).
CREATE TABLE platform.socket_io_attachments (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  payload bytea
);

GRANT SELECT, INSERT, DELETE ON platform.socket_io_attachments TO shearpath_app;
GRANT USAGE ON SEQUENCE platform.socket_io_attachments_id_seq TO shearpath_app;
GRANT SELECT ON platform.socket_io_attachments TO shearpath_readonly;

-- migrate:down
-- Loses data: messages parked for at most 30 seconds, already delivered or no longer wanted.

DROP TABLE platform.socket_io_attachments;
REVOKE SELECT ON platform.outbox_event FROM shearpath_app;
