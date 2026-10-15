CREATE SCHEMA platform;

ALTER SCHEMA platform OWNER TO shearpath_migrator;

CREATE FUNCTION platform.current_workspace_id() RETURNS uuid
    LANGUAGE sql STABLE
    RETURN (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid;

ALTER FUNCTION platform.current_workspace_id() OWNER TO shearpath_migrator;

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

ALTER TABLE ONLY platform.workspace
    ADD CONSTRAINT workspace_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);

ALTER TABLE platform.workspace ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON platform.workspace USING ((id = platform.current_workspace_id()));

GRANT USAGE ON SCHEMA platform TO shearpath_app;
GRANT USAGE ON SCHEMA platform TO shearpath_events;
GRANT USAGE ON SCHEMA platform TO shearpath_readonly;

GRANT CREATE ON SCHEMA public TO shearpath_migrator;

GRANT SELECT ON TABLE platform.workspace TO shearpath_app;
GRANT SELECT ON TABLE platform.workspace TO shearpath_readonly;

GRANT SELECT ON TABLE public.schema_migrations TO shearpath_app;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_events;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_readonly;
