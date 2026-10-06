CREATE SCHEMA inventory;

ALTER SCHEMA inventory OWNER TO shearpath_migrator;

CREATE SCHEMA platform;

ALTER SCHEMA platform OWNER TO shearpath_migrator;

CREATE TABLE inventory.reservation (
    workspace_id uuid DEFAULT (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sheet_id uuid NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT reservation_quantity_check CHECK ((quantity > 0))
);

ALTER TABLE ONLY inventory.reservation FORCE ROW LEVEL SECURITY;

ALTER TABLE inventory.reservation OWNER TO shearpath_migrator;

CREATE TABLE inventory.sheet (
    workspace_id uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    material text NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT sheet_quantity_check CHECK ((quantity >= 0))
);

ALTER TABLE ONLY inventory.sheet FORCE ROW LEVEL SECURITY;

ALTER TABLE inventory.sheet OWNER TO shearpath_migrator;

CREATE TABLE platform.consumer_checkpoint (
    consumer text NOT NULL,
    publication_seq bigint DEFAULT 0 NOT NULL
);

ALTER TABLE platform.consumer_checkpoint OWNER TO shearpath_migrator;

CREATE TABLE platform.idempotency_key (
    workspace_id uuid DEFAULT (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid NOT NULL,
    key text NOT NULL,
    request_hash text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idempotency_key_key_check CHECK (((length(key) >= 1) AND (length(key) <= 255)))
);

ALTER TABLE ONLY platform.idempotency_key FORCE ROW LEVEL SECURITY;

ALTER TABLE platform.idempotency_key OWNER TO shearpath_migrator;

CREATE TABLE platform.outbox_event (
    id bigint NOT NULL,
    workspace_id uuid DEFAULT (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid NOT NULL,
    type text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    publication_seq bigint
);

ALTER TABLE ONLY platform.outbox_event FORCE ROW LEVEL SECURITY;

ALTER TABLE platform.outbox_event OWNER TO shearpath_migrator;

ALTER TABLE platform.outbox_event ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME platform.outbox_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE platform.socket_io_attachments (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    payload bytea
);

ALTER TABLE platform.socket_io_attachments OWNER TO shearpath_migrator;

CREATE SEQUENCE platform.socket_io_attachments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE platform.socket_io_attachments_id_seq OWNER TO shearpath_migrator;

ALTER SEQUENCE platform.socket_io_attachments_id_seq OWNED BY platform.socket_io_attachments.id;

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);

ALTER TABLE public.schema_migrations OWNER TO postgres;

ALTER TABLE ONLY platform.socket_io_attachments ALTER COLUMN id SET DEFAULT nextval('platform.socket_io_attachments_id_seq'::regclass);

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY inventory.sheet
    ADD CONSTRAINT sheet_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY platform.consumer_checkpoint
    ADD CONSTRAINT consumer_checkpoint_pkey PRIMARY KEY (consumer);

ALTER TABLE ONLY platform.idempotency_key
    ADD CONSTRAINT idempotency_key_pkey PRIMARY KEY (workspace_id, key);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_publication_seq_key UNIQUE (publication_seq);

ALTER TABLE ONLY platform.socket_io_attachments
    ADD CONSTRAINT socket_io_attachments_id_key UNIQUE (id);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);

CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event USING btree (workspace_id, publication_seq);

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_workspace_id_sheet_id_fkey FOREIGN KEY (workspace_id, sheet_id) REFERENCES inventory.sheet(workspace_id, id);

ALTER TABLE inventory.reservation ENABLE ROW LEVEL SECURITY;

ALTER TABLE inventory.sheet ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON inventory.reservation USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY workspace_isolation ON inventory.sheet USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;

CREATE POLICY outbox_publisher ON platform.outbox_event TO shearpath_events USING (true);

CREATE POLICY workspace_isolation ON platform.idempotency_key USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY workspace_isolation ON platform.outbox_event USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

GRANT USAGE ON SCHEMA inventory TO shearpath_app;
GRANT USAGE ON SCHEMA inventory TO shearpath_readonly;

GRANT USAGE ON SCHEMA platform TO shearpath_app;
GRANT USAGE ON SCHEMA platform TO shearpath_readonly;
GRANT USAGE ON SCHEMA platform TO shearpath_events;

GRANT SELECT,INSERT ON TABLE inventory.reservation TO shearpath_app;
GRANT SELECT ON TABLE inventory.reservation TO shearpath_readonly;

GRANT SELECT ON TABLE inventory.sheet TO shearpath_app;
GRANT SELECT ON TABLE inventory.sheet TO shearpath_readonly;

GRANT SELECT,INSERT,UPDATE ON TABLE platform.consumer_checkpoint TO shearpath_events;
GRANT SELECT ON TABLE platform.consumer_checkpoint TO shearpath_readonly;

GRANT SELECT,INSERT ON TABLE platform.idempotency_key TO shearpath_app;
GRANT SELECT ON TABLE platform.idempotency_key TO shearpath_readonly;

GRANT SELECT,INSERT ON TABLE platform.outbox_event TO shearpath_app;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_readonly;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_events;

GRANT UPDATE(publication_seq) ON TABLE platform.outbox_event TO shearpath_events;

GRANT SELECT,INSERT,DELETE ON TABLE platform.socket_io_attachments TO shearpath_app;
GRANT SELECT,INSERT,DELETE ON TABLE platform.socket_io_attachments TO shearpath_events;
GRANT SELECT ON TABLE platform.socket_io_attachments TO shearpath_readonly;

GRANT USAGE ON SEQUENCE platform.socket_io_attachments_id_seq TO shearpath_app;
GRANT USAGE ON SEQUENCE platform.socket_io_attachments_id_seq TO shearpath_events;

GRANT SELECT ON TABLE public.schema_migrations TO shearpath_app;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_readonly;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_events;
