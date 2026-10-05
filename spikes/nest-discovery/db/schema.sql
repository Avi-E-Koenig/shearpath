\restrict dbmate

-- Dumped from database version 18.6 (Debian 18.6-1.pgdg13+2)
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: inventory; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA inventory;


--
-- Name: platform; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA platform;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: reservation; Type: TABLE; Schema: inventory; Owner: -
--

CREATE TABLE inventory.reservation (
    workspace_id uuid DEFAULT (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sheet_id uuid NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT reservation_quantity_check CHECK ((quantity > 0))
);

ALTER TABLE ONLY inventory.reservation FORCE ROW LEVEL SECURITY;


--
-- Name: sheet; Type: TABLE; Schema: inventory; Owner: -
--

CREATE TABLE inventory.sheet (
    workspace_id uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    material text NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT sheet_quantity_check CHECK ((quantity >= 0))
);

ALTER TABLE ONLY inventory.sheet FORCE ROW LEVEL SECURITY;


--
-- Name: outbox_event; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.outbox_event (
    id bigint NOT NULL,
    workspace_id uuid DEFAULT (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid NOT NULL,
    type text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    publication_seq bigint
);

ALTER TABLE ONLY platform.outbox_event FORCE ROW LEVEL SECURITY;


--
-- Name: outbox_event_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

ALTER TABLE platform.outbox_event ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME platform.outbox_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: reservation reservation_pkey; Type: CONSTRAINT; Schema: inventory; Owner: -
--

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_pkey PRIMARY KEY (workspace_id, id);


--
-- Name: sheet sheet_pkey; Type: CONSTRAINT; Schema: inventory; Owner: -
--

ALTER TABLE ONLY inventory.sheet
    ADD CONSTRAINT sheet_pkey PRIMARY KEY (workspace_id, id);


--
-- Name: outbox_event outbox_event_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_pkey PRIMARY KEY (id);


--
-- Name: outbox_event outbox_event_publication_seq_key; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_publication_seq_key UNIQUE (publication_seq);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: outbox_event_workspace_seq; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event USING btree (workspace_id, publication_seq);


--
-- Name: reservation reservation_workspace_id_sheet_id_fkey; Type: FK CONSTRAINT; Schema: inventory; Owner: -
--

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_workspace_id_sheet_id_fkey FOREIGN KEY (workspace_id, sheet_id) REFERENCES inventory.sheet(workspace_id, id);


--
-- Name: reservation; Type: ROW SECURITY; Schema: inventory; Owner: -
--

ALTER TABLE inventory.reservation ENABLE ROW LEVEL SECURITY;

--
-- Name: sheet; Type: ROW SECURITY; Schema: inventory; Owner: -
--

ALTER TABLE inventory.sheet ENABLE ROW LEVEL SECURITY;

--
-- Name: reservation workspace_isolation; Type: POLICY; Schema: inventory; Owner: -
--

CREATE POLICY workspace_isolation ON inventory.reservation USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));


--
-- Name: sheet workspace_isolation; Type: POLICY; Schema: inventory; Owner: -
--

CREATE POLICY workspace_isolation ON inventory.sheet USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));


--
-- Name: outbox_event; Type: ROW SECURITY; Schema: platform; Owner: -
--

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;

--
-- Name: outbox_event workspace_isolation; Type: POLICY; Schema: platform; Owner: -
--

CREATE POLICY workspace_isolation ON platform.outbox_event USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));


--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('20261005120000'),
    ('20261005130000');
