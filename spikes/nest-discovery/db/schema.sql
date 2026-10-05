\restrict dbmate

-- Dumped from database version 18.6 (Debian 18.6-1.pgdg13+2)
-- Dumped by pg_dump version 18.6 (Debian 18.6-1.pgdg13+2)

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


SET default_tablespace = '';

SET default_table_access_method = heap;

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
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: sheet sheet_pkey; Type: CONSTRAINT; Schema: inventory; Owner: -
--

ALTER TABLE ONLY inventory.sheet
    ADD CONSTRAINT sheet_pkey PRIMARY KEY (workspace_id, id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: sheet; Type: ROW SECURITY; Schema: inventory; Owner: -
--

ALTER TABLE inventory.sheet ENABLE ROW LEVEL SECURITY;

--
-- Name: sheet workspace_isolation; Type: POLICY; Schema: inventory; Owner: -
--

CREATE POLICY workspace_isolation ON inventory.sheet USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));


--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('20261005120000');
