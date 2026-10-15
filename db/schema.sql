CREATE SCHEMA platform;

ALTER SCHEMA platform OWNER TO shearpath_migrator;

CREATE FUNCTION platform.current_workspace_id() RETURNS uuid
    LANGUAGE sql STABLE
    RETURN (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid;

ALTER FUNCTION platform.current_workspace_id() OWNER TO shearpath_migrator;

CREATE TABLE platform.idempotency_key (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    key text NOT NULL,
    request_hash text NOT NULL,
    outcome text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idempotency_key_key_check CHECK (((length(key) >= 1) AND (length(key) <= 255))),
    CONSTRAINT idempotency_key_outcome_check CHECK ((outcome = ANY (ARRAY['done'::text, 'refused'::text])))
);

ALTER TABLE ONLY platform.idempotency_key FORCE ROW LEVEL SECURITY;

ALTER TABLE platform.idempotency_key OWNER TO shearpath_migrator;

CREATE TABLE platform.outbox_event (
    id bigint NOT NULL,
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    type text NOT NULL,
    schema_version integer NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    publication_seq bigint,
    CONSTRAINT outbox_event_schema_version_check CHECK ((schema_version > 0)),
    CONSTRAINT outbox_event_type_check CHECK ((type ~ '^[A-Z][A-Za-z]+$'::text))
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

CREATE TABLE platform.workspace (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    fictional boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT workspace_name_check CHECK (((length(name) >= 1) AND (length(name) <= 200)))
);

ALTER TABLE ONLY platform.workspace FORCE ROW LEVEL SECURITY;

ALTER TABLE platform.workspace OWNER TO shearpath_migrator;

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);

ALTER TABLE public.schema_migrations OWNER TO shearpath_migrator;

ALTER TABLE ONLY platform.idempotency_key
    ADD CONSTRAINT idempotency_key_pkey PRIMARY KEY (workspace_id, key);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_publication_seq_key UNIQUE (publication_seq);

ALTER TABLE ONLY platform.workspace
    ADD CONSTRAINT workspace_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);

CREATE INDEX outbox_event_unnumbered ON platform.outbox_event USING btree (id) WHERE (publication_seq IS NULL);

CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event USING btree (workspace_id, publication_seq);

ALTER TABLE ONLY platform.idempotency_key
    ADD CONSTRAINT idempotency_key_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;

CREATE POLICY outbox_publisher ON platform.outbox_event TO shearpath_events USING (true);

ALTER TABLE platform.workspace ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON platform.idempotency_key USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON platform.outbox_event USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON platform.workspace USING ((id = platform.current_workspace_id()));

GRANT USAGE ON SCHEMA platform TO shearpath_app;
GRANT USAGE ON SCHEMA platform TO shearpath_events;
GRANT USAGE ON SCHEMA platform TO shearpath_readonly;

GRANT CREATE ON SCHEMA public TO shearpath_migrator;

GRANT SELECT,INSERT ON TABLE platform.idempotency_key TO shearpath_app;
GRANT SELECT ON TABLE platform.idempotency_key TO shearpath_readonly;

GRANT INSERT ON TABLE platform.outbox_event TO shearpath_app;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_events;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_readonly;

GRANT UPDATE(publication_seq) ON TABLE platform.outbox_event TO shearpath_events;

GRANT SELECT ON TABLE platform.workspace TO shearpath_app;
GRANT SELECT ON TABLE platform.workspace TO shearpath_readonly;

GRANT SELECT ON TABLE public.schema_migrations TO shearpath_app;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_events;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_readonly;
