CREATE SCHEMA auth;

ALTER SCHEMA auth OWNER TO shearpath_migrator;

CREATE SCHEMA coordination;

ALTER SCHEMA coordination OWNER TO shearpath_migrator;

CREATE SCHEMA inventory;

ALTER SCHEMA inventory OWNER TO shearpath_migrator;

CREATE SCHEMA ledger;

ALTER SCHEMA ledger OWNER TO shearpath_migrator;

CREATE SCHEMA ordering;

ALTER SCHEMA ordering OWNER TO shearpath_migrator;

CREATE SCHEMA planning;

ALTER SCHEMA planning OWNER TO shearpath_migrator;

CREATE SCHEMA platform;

ALTER SCHEMA platform OWNER TO shearpath_migrator;

CREATE SCHEMA production;

ALTER SCHEMA production OWNER TO shearpath_migrator;

CREATE FUNCTION auth.distinct_roles(roles text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT
    RETURN (cardinality(roles) = (SELECT count(DISTINCT role.role) AS count FROM unnest(distinct_roles.roles) role(role)));

ALTER FUNCTION auth.distinct_roles(roles text[]) OWNER TO shearpath_migrator;

CREATE FUNCTION platform.current_workspace_id() RETURNS uuid
    LANGUAGE sql STABLE
    RETURN (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid;

ALTER FUNCTION platform.current_workspace_id() OWNER TO shearpath_migrator;

CREATE TABLE auth.account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    username text NOT NULL,
    display_name text NOT NULL,
    password_hash text NOT NULL,
    must_change_password boolean NOT NULL,
    disabled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_display_name_check CHECK (((length(display_name) >= 1) AND (length(display_name) <= 200))),
    CONSTRAINT account_password_hash_check CHECK ((password_hash ~ '^[$]argon2id[$]'::text)),
    CONSTRAINT account_username_check CHECK ((username ~ '^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$'::text))
);

ALTER TABLE auth.account OWNER TO shearpath_migrator;

CREATE TABLE auth.attempt (
    id bigint NOT NULL,
    username text NOT NULL,
    address inet NOT NULL,
    succeeded boolean NOT NULL,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT attempt_username_check CHECK ((length(username) <= 200))
);

ALTER TABLE auth.attempt OWNER TO shearpath_migrator;

ALTER TABLE auth.attempt ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME auth.attempt_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE auth.membership (
    account_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    roles text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_roles_check CHECK ((((cardinality(roles) >= 1) AND (cardinality(roles) <= 5)) AND (roles <@ ARRAY['planner'::text, 'warehouse'::text, 'operator'::text, 'supervisor'::text, 'administrator'::text]) AND auth.distinct_roles(roles)))
);

ALTER TABLE ONLY auth.membership FORCE ROW LEVEL SECURITY;

ALTER TABLE auth.membership OWNER TO shearpath_migrator;

CREATE TABLE auth.session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash bytea NOT NULL,
    user_id uuid,
    workspace_id uuid,
    shared_device boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT session_token_hash_check CHECK ((length(token_hash) = 32)),
    CONSTRAINT session_workspace_or_user CHECK (((workspace_id IS NOT NULL) OR (user_id IS NOT NULL)))
);

ALTER TABLE ONLY auth.session FORCE ROW LEVEL SECURITY;

ALTER TABLE auth.session OWNER TO shearpath_migrator;

CREATE TABLE coordination.notification (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    role text NOT NULL,
    station_id uuid,
    kind text NOT NULL,
    subject_type text NOT NULL,
    subject_id uuid NOT NULL,
    message text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    raised_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_details_check CHECK ((jsonb_typeof(details) = 'object'::text)),
    CONSTRAINT notification_kind_check CHECK ((kind = 'order-revision-pending'::text)),
    CONSTRAINT notification_message_check CHECK (((length(message) >= 1) AND (length(message) <= 500))),
    CONSTRAINT notification_role_check CHECK ((role = ANY (ARRAY['planner'::text, 'warehouse'::text, 'operator'::text, 'supervisor'::text]))),
    CONSTRAINT notification_subject_type_check CHECK ((subject_type = 'order'::text))
);

ALTER TABLE ONLY coordination.notification FORCE ROW LEVEL SECURITY;

ALTER TABLE coordination.notification OWNER TO shearpath_migrator;

CREATE TABLE coordination.task (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    role text NOT NULL,
    station_id uuid,
    kind text NOT NULL,
    subject_type text NOT NULL,
    subject_id uuid NOT NULL,
    title text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_by_role text,
    claimed_by_name text,
    claimed_at timestamp with time zone,
    resolved_at timestamp with time zone,
    resolution text,
    claimed_by_user_id uuid,
    CONSTRAINT task_check CHECK (((state = 'open'::text) = (claimed_at IS NULL))),
    CONSTRAINT task_check1 CHECK ((((claimed_at IS NULL) = (claimed_by_role IS NULL)) AND ((claimed_at IS NULL) = (claimed_by_name IS NULL)))),
    CONSTRAINT task_check2 CHECK (((state = 'resolved'::text) = (resolved_at IS NOT NULL))),
    CONSTRAINT task_check3 CHECK (((resolved_at IS NULL) = (resolution IS NULL))),
    CONSTRAINT task_claimed_by_name_check CHECK (((length(claimed_by_name) >= 1) AND (length(claimed_by_name) <= 100))),
    CONSTRAINT task_claimed_by_role_check CHECK ((claimed_by_role = ANY (ARRAY['planner'::text, 'warehouse'::text, 'operator'::text, 'supervisor'::text]))),
    CONSTRAINT task_claimed_by_user_check CHECK (((claimed_by_user_id IS NULL) OR (claimed_at IS NOT NULL))),
    CONSTRAINT task_details_check CHECK ((jsonb_typeof(details) = 'object'::text)),
    CONSTRAINT task_kind_check CHECK ((kind = ANY (ARRAY['order-revision-exception'::text, 'revision-acknowledgment'::text, 'surplus-decision'::text]))),
    CONSTRAINT task_resolution_check CHECK (((length(resolution) >= 1) AND (length(resolution) <= 500))),
    CONSTRAINT task_role_check CHECK ((role = ANY (ARRAY['planner'::text, 'warehouse'::text, 'operator'::text, 'supervisor'::text]))),
    CONSTRAINT task_state_check CHECK ((state = ANY (ARRAY['open'::text, 'claimed'::text, 'resolved'::text]))),
    CONSTRAINT task_subject_type_check CHECK ((subject_type = ANY (ARRAY['order'::text, 'work_order'::text, 'part_group'::text]))),
    CONSTRAINT task_title_check CHECK (((length(title) >= 1) AND (length(title) <= 500)))
);

ALTER TABLE ONLY coordination.task FORCE ROW LEVEL SECURITY;

ALTER TABLE coordination.task OWNER TO shearpath_migrator;

CREATE TABLE inventory.lot (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    stock_item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    material text NOT NULL,
    thickness_mm numeric(6,2) NOT NULL,
    width_mm integer NOT NULL,
    length_mm integer NOT NULL,
    on_hand integer NOT NULL,
    reserved integer DEFAULT 0 NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lot_check CHECK ((reserved <= on_hand)),
    CONSTRAINT lot_length_mm_check CHECK ((length_mm > 0)),
    CONSTRAINT lot_material_check CHECK (((length(material) >= 1) AND (length(material) <= 100))),
    CONSTRAINT lot_on_hand_check CHECK ((on_hand >= 0)),
    CONSTRAINT lot_reserved_check CHECK ((reserved >= 0)),
    CONSTRAINT lot_thickness_mm_check CHECK ((thickness_mm > (0)::numeric)),
    CONSTRAINT lot_width_mm_check CHECK ((width_mm > 0))
);

ALTER TABLE ONLY inventory.lot FORCE ROW LEVEL SECURITY;

ALTER TABLE inventory.lot OWNER TO shearpath_migrator;

CREATE TABLE inventory.reservation (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lot_id uuid NOT NULL,
    cutting_job_id uuid NOT NULL,
    quantity integer NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    transfer_id uuid,
    CONSTRAINT reservation_check CHECK (((state = 'active'::text) = (ended_at IS NULL))),
    CONSTRAINT reservation_check1 CHECK (((state = 'issued'::text) = (transfer_id IS NOT NULL))),
    CONSTRAINT reservation_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT reservation_state_check CHECK ((state = ANY (ARRAY['active'::text, 'issued'::text, 'cancelled'::text])))
);

ALTER TABLE ONLY inventory.reservation FORCE ROW LEVEL SECURITY;

ALTER TABLE inventory.reservation OWNER TO shearpath_migrator;

CREATE TABLE ledger.balance (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT balance_quantity_check CHECK ((quantity >= 0))
);

ALTER TABLE ONLY ledger.balance FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.balance OWNER TO shearpath_migrator;

CREATE TABLE ledger.location (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    CONSTRAINT location_code_check CHECK ((code ~ '^[a-z0-9][a-z0-9-]{0,62}$'::text)),
    CONSTRAINT location_name_check CHECK (((length(name) >= 1) AND (length(name) <= 200))),
    CONSTRAINT location_type_check CHECK ((type = ANY (ARRAY['warehouse'::text, 'station_input'::text, 'station_output'::text, 'in_transit'::text, 'remnant_storage'::text, 'scrap'::text, 'finished_goods'::text])))
);

ALTER TABLE ONLY ledger.location FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.location OWNER TO shearpath_migrator;

CREATE TABLE ledger.stock_item (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    unit text NOT NULL,
    owner text NOT NULL,
    CONSTRAINT stock_item_owner_check CHECK ((owner = ANY (ARRAY['inventory'::text, 'production'::text]))),
    CONSTRAINT stock_item_unit_check CHECK ((unit = ANY (ARRAY['sheets'::text, 'pieces'::text, 'strips'::text])))
);

ALTER TABLE ONLY ledger.stock_item FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_item OWNER TO shearpath_migrator;

CREATE TABLE ledger.stock_line (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id bigint NOT NULL,
    txn_id uuid NOT NULL,
    item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT stock_line_quantity_check CHECK ((quantity <> 0))
);

ALTER TABLE ONLY ledger.stock_line FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_line OWNER TO shearpath_migrator;

ALTER TABLE ledger.stock_line ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ledger.stock_line_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ledger.stock_txn (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    posted_at timestamp with time zone DEFAULT now() NOT NULL,
    transfer_id uuid,
    CONSTRAINT stock_txn_kind_check CHECK ((kind = ANY (ARRAY['opening'::text, 'transfer'::text, 'consume'::text, 'produce'::text, 'scrap'::text, 'correction'::text, 'split'::text])))
);

ALTER TABLE ONLY ledger.stock_txn FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_txn OWNER TO shearpath_migrator;

CREATE TABLE ledger.transfer (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    from_location_id uuid NOT NULL,
    transit_location_id uuid NOT NULL,
    to_location_id uuid NOT NULL,
    quantity integer NOT NULL,
    state text DEFAULT 'requested'::text NOT NULL,
    received_quantity integer DEFAULT 0 NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    dispatched_at timestamp with time zone,
    CONSTRAINT transfer_check CHECK ((received_quantity <= quantity)),
    CONSTRAINT transfer_check1 CHECK ((from_location_id <> to_location_id)),
    CONSTRAINT transfer_check2 CHECK (((state = 'requested'::text) = (dispatched_at IS NULL))),
    CONSTRAINT transfer_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT transfer_received_quantity_check CHECK ((received_quantity >= 0)),
    CONSTRAINT transfer_state_check CHECK ((state = ANY (ARRAY['requested'::text, 'in_transit'::text, 'partially_arrived'::text, 'arrived'::text])))
);

ALTER TABLE ONLY ledger.transfer FORCE ROW LEVEL SECURITY;

ALTER TABLE ledger.transfer OWNER TO shearpath_migrator;

CREATE TABLE ordering.external_id_map (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    source_system text NOT NULL,
    kind text NOT NULL,
    source_order_id text NOT NULL,
    source_line_id text,
    source_revision text NOT NULL,
    internal_id uuid NOT NULL,
    import_id uuid NOT NULL,
    CONSTRAINT external_id_map_check CHECK (((kind = 'order'::text) = (source_line_id IS NULL))),
    CONSTRAINT external_id_map_kind_check CHECK ((kind = ANY (ARRAY['order'::text, 'order_item'::text]))),
    CONSTRAINT external_id_map_source_line_id_check CHECK (((length(source_line_id) >= 1) AND (length(source_line_id) <= 64))),
    CONSTRAINT external_id_map_source_order_id_check CHECK (((length(source_order_id) >= 1) AND (length(source_order_id) <= 64))),
    CONSTRAINT external_id_map_source_revision_check CHECK (((length(source_revision) >= 1) AND (length(source_revision) <= 64)))
);

ALTER TABLE ONLY ordering.external_id_map FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering.external_id_map OWNER TO shearpath_migrator;

CREATE TABLE ordering.import_batch (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_system text NOT NULL,
    transport text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    imported_count integer NOT NULL,
    duplicate_count integer NOT NULL,
    rejected_count integer NOT NULL,
    CONSTRAINT import_batch_duplicate_count_check CHECK ((duplicate_count >= 0)),
    CONSTRAINT import_batch_imported_count_check CHECK ((imported_count >= 0)),
    CONSTRAINT import_batch_rejected_count_check CHECK ((rejected_count >= 0)),
    CONSTRAINT import_batch_source_system_check CHECK (((length(source_system) >= 1) AND (length(source_system) <= 64))),
    CONSTRAINT import_batch_transport_check CHECK ((transport = 'api'::text))
);

ALTER TABLE ONLY ordering.import_batch FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering.import_batch OWNER TO shearpath_migrator;

CREATE TABLE ordering.import_record (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    import_id uuid NOT NULL,
    "position" integer NOT NULL,
    outcome text NOT NULL,
    order_id uuid,
    payload jsonb NOT NULL,
    errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT import_record_check CHECK (((outcome = 'rejected'::text) = (order_id IS NULL))),
    CONSTRAINT import_record_check1 CHECK (((outcome <> 'rejected'::text) OR (errors <> '[]'::jsonb))),
    CONSTRAINT import_record_errors_check CHECK ((jsonb_typeof(errors) = 'array'::text)),
    CONSTRAINT import_record_outcome_check CHECK ((outcome = ANY (ARRAY['imported'::text, 'duplicate'::text, 'rejected'::text]))),
    CONSTRAINT import_record_position_check CHECK (("position" >= 0))
);

ALTER TABLE ONLY ordering.import_record FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering.import_record OWNER TO shearpath_migrator;

CREATE TABLE ordering."order" (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    import_id uuid NOT NULL,
    customer text NOT NULL,
    status text DEFAULT 'pending_approval'::text NOT NULL,
    decided_at timestamp with time zone,
    decision_note text,
    CONSTRAINT order_check CHECK (((status = 'pending_approval'::text) = (decided_at IS NULL))),
    CONSTRAINT order_check1 CHECK (((decision_note IS NULL) OR (decided_at IS NOT NULL))),
    CONSTRAINT order_customer_check CHECK (((length(customer) >= 1) AND (length(customer) <= 200))),
    CONSTRAINT order_decision_note_check CHECK (((length(decision_note) >= 1) AND (length(decision_note) <= 500))),
    CONSTRAINT order_status_check CHECK ((status = ANY (ARRAY['pending_approval'::text, 'accepted'::text, 'rejected'::text])))
);

ALTER TABLE ONLY ordering."order" FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering."order" OWNER TO shearpath_migrator;

CREATE TABLE ordering.order_item_revision (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_item_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision integer NOT NULL,
    order_id uuid NOT NULL,
    "position" integer NOT NULL,
    material text NOT NULL,
    thickness_mm numeric(6,2) NOT NULL,
    width_mm numeric(7,1) NOT NULL,
    length_mm numeric(7,1) NOT NULL,
    quantity integer NOT NULL,
    rotation_allowed boolean NOT NULL,
    CONSTRAINT order_item_revision_length_mm_check CHECK ((length_mm > (0)::numeric)),
    CONSTRAINT order_item_revision_material_check CHECK (((length(material) >= 1) AND (length(material) <= 100))),
    CONSTRAINT order_item_revision_position_check CHECK (("position" >= 0)),
    CONSTRAINT order_item_revision_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT order_item_revision_revision_check CHECK ((revision > 0)),
    CONSTRAINT order_item_revision_thickness_mm_check CHECK ((thickness_mm > (0)::numeric)),
    CONSTRAINT order_item_revision_width_mm_check CHECK ((width_mm > (0)::numeric))
);

ALTER TABLE ONLY ordering.order_item_revision FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering.order_item_revision OWNER TO shearpath_migrator;

CREATE TABLE ordering.order_revision (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    order_id uuid NOT NULL,
    revision integer NOT NULL,
    import_id uuid NOT NULL,
    source_revision text NOT NULL,
    items jsonb NOT NULL,
    status text DEFAULT 'pending_approval'::text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decision_note text,
    CONSTRAINT order_revision_check CHECK (((status = 'pending_approval'::text) = (decided_at IS NULL))),
    CONSTRAINT order_revision_check1 CHECK (((decision_note IS NULL) OR (decided_at IS NOT NULL))),
    CONSTRAINT order_revision_decision_note_check CHECK (((length(decision_note) >= 1) AND (length(decision_note) <= 500))),
    CONSTRAINT order_revision_items_check CHECK (((jsonb_typeof(items) = 'array'::text) AND (items <> '[]'::jsonb))),
    CONSTRAINT order_revision_revision_check CHECK ((revision > 1)),
    CONSTRAINT order_revision_source_revision_check CHECK (((length(source_revision) >= 1) AND (length(source_revision) <= 64))),
    CONSTRAINT order_revision_status_check CHECK ((status = ANY (ARRAY['pending_approval'::text, 'accepted'::text, 'rejected'::text])))
);

ALTER TABLE ONLY ordering.order_revision FORCE ROW LEVEL SECURITY;

ALTER TABLE ordering.order_revision OWNER TO shearpath_migrator;

CREATE TABLE planning.cutting_job (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cutting_profile_revision_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    released_candidate_id uuid,
    released_at timestamp with time zone,
    reservation_id uuid,
    reservation_refusal jsonb,
    CONSTRAINT cutting_job_check CHECK (((status = 'released'::text) = (released_at IS NOT NULL))),
    CONSTRAINT cutting_job_check1 CHECK (((status = 'released'::text) = (released_candidate_id IS NOT NULL))),
    CONSTRAINT cutting_job_check2 CHECK (((reservation_id IS NULL) OR (status = 'released'::text))),
    CONSTRAINT cutting_job_check3 CHECK (((reservation_id IS NULL) OR (reservation_refusal IS NULL))),
    CONSTRAINT cutting_job_reservation_refusal_check CHECK ((jsonb_typeof(reservation_refusal) = 'object'::text)),
    CONSTRAINT cutting_job_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'released'::text])))
);

ALTER TABLE ONLY planning.cutting_job FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.cutting_job OWNER TO shearpath_migrator;

CREATE TABLE planning.cutting_profile_revision (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cutting_profile_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision integer NOT NULL,
    name text NOT NULL,
    kerf_mm numeric(5,2) NOT NULL,
    edge_trim_mm numeric(6,2) NOT NULL,
    stages integer NOT NULL,
    first_cut text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cutting_profile_revision_edge_trim_mm_check CHECK ((edge_trim_mm >= (0)::numeric)),
    CONSTRAINT cutting_profile_revision_first_cut_check CHECK ((first_cut = ANY (ARRAY['any'::text, 'vertical'::text, 'horizontal'::text]))),
    CONSTRAINT cutting_profile_revision_kerf_mm_check CHECK ((kerf_mm >= (0)::numeric)),
    CONSTRAINT cutting_profile_revision_name_check CHECK (((length(name) >= 1) AND (length(name) <= 100))),
    CONSTRAINT cutting_profile_revision_revision_check CHECK ((revision > 0)),
    CONSTRAINT cutting_profile_revision_stages_check CHECK (((stages >= 1) AND (stages <= 10)))
);

ALTER TABLE ONLY planning.cutting_profile_revision FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.cutting_profile_revision OWNER TO shearpath_migrator;

CREATE TABLE planning.layout_candidate (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cutting_job_id uuid NOT NULL,
    source text NOT NULL,
    solver_commit text NOT NULL,
    certificate jsonb NOT NULL,
    layout jsonb NOT NULL,
    sheets integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT layout_candidate_sheets_check CHECK ((sheets > 0)),
    CONSTRAINT layout_candidate_solver_commit_check CHECK ((solver_commit ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT layout_candidate_source_check CHECK ((source = ANY (ARRAY['precomputed'::text, 'solver'::text])))
);

ALTER TABLE ONLY planning.layout_candidate FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.layout_candidate OWNER TO shearpath_migrator;

CREATE TABLE planning.route_step (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    work_order_revision_id uuid NOT NULL,
    "position" integer NOT NULL,
    operation text NOT NULL,
    CONSTRAINT route_step_operation_check CHECK ((operation = ANY (ARRAY['cut'::text, 'fold'::text]))),
    CONSTRAINT route_step_position_check CHECK (("position" >= 0))
);

ALTER TABLE ONLY planning.route_step FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.route_step OWNER TO shearpath_migrator;

CREATE TABLE planning.solve_job (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cutting_job_id uuid NOT NULL,
    instance jsonb NOT NULL,
    settings jsonb NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer NOT NULL,
    attempt_token uuid,
    lease_expires_at timestamp with time zone,
    candidate_id uuid,
    stop_reason text,
    solver_commit text,
    failure text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    run_seconds numeric(9,3),
    first_layout_seconds numeric(9,3),
    memory_limit_mb integer,
    peak_memory_mb integer,
    CONSTRAINT solve_job_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT solve_job_check CHECK ((attempts <= max_attempts)),
    CONSTRAINT solve_job_check1 CHECK (((state = 'running'::text) = (lease_expires_at IS NOT NULL))),
    CONSTRAINT solve_job_check2 CHECK (((state <> 'running'::text) OR (attempt_token IS NOT NULL))),
    CONSTRAINT solve_job_check3 CHECK (((state = 'done'::text) = ((candidate_id IS NOT NULL) AND (stop_reason IS NOT NULL) AND (solver_commit IS NOT NULL)))),
    CONSTRAINT solve_job_check4 CHECK (((state = 'failed'::text) = (failure IS NOT NULL))),
    CONSTRAINT solve_job_check5 CHECK (((state = ANY (ARRAY['done'::text, 'failed'::text])) = (finished_at IS NOT NULL))),
    CONSTRAINT solve_job_failure_check CHECK (((length(failure) >= 1) AND (length(failure) <= 2000))),
    CONSTRAINT solve_job_first_layout_seconds_check CHECK (((first_layout_seconds >= (0)::numeric) AND (first_layout_seconds <= run_seconds))),
    CONSTRAINT solve_job_instance_check CHECK ((jsonb_typeof(instance) = 'object'::text)),
    CONSTRAINT solve_job_max_attempts_check CHECK ((max_attempts > 0)),
    CONSTRAINT solve_job_memory_limit_mb_check CHECK ((memory_limit_mb > 0)),
    CONSTRAINT solve_job_peak_memory_mb_check CHECK ((peak_memory_mb >= 0)),
    CONSTRAINT solve_job_run_seconds_check CHECK ((run_seconds >= (0)::numeric)),
    CONSTRAINT solve_job_settings_check CHECK ((jsonb_typeof(settings) = 'object'::text)),
    CONSTRAINT solve_job_solver_commit_check CHECK ((solver_commit ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT solve_job_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT solve_job_stop_reason_check CHECK ((stop_reason = ANY (ARRAY['finished'::text, 'quiet-period'::text, 'time-limit'::text, 'memory-limit'::text, 'crashed'::text])))
);

ALTER TABLE ONLY planning.solve_job FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.solve_job OWNER TO shearpath_migrator;

CREATE TABLE planning.work_order_revision (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    work_order_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision integer NOT NULL,
    cutting_job_id uuid NOT NULL,
    "position" integer NOT NULL,
    order_item_id uuid NOT NULL,
    order_item_revision integer NOT NULL,
    quantity integer NOT NULL,
    status text DEFAULT 'released'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT work_order_revision_order_item_revision_check CHECK ((order_item_revision > 0)),
    CONSTRAINT work_order_revision_position_check CHECK (("position" >= 0)),
    CONSTRAINT work_order_revision_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT work_order_revision_revision_check CHECK ((revision > 0)),
    CONSTRAINT work_order_revision_status_check CHECK ((status = 'released'::text))
);

ALTER TABLE ONLY planning.work_order_revision FORCE ROW LEVEL SECURITY;

ALTER TABLE planning.work_order_revision OWNER TO shearpath_migrator;

CREATE TABLE platform.consumer_checkpoint (
    consumer text NOT NULL,
    publication_seq bigint DEFAULT 0 NOT NULL,
    CONSTRAINT consumer_checkpoint_consumer_check CHECK ((consumer ~ '^[a-z][a-z-]*$'::text)),
    CONSTRAINT consumer_checkpoint_publication_seq_check CHECK ((publication_seq >= 0))
);

ALTER TABLE platform.consumer_checkpoint OWNER TO shearpath_migrator;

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
    topics text[] DEFAULT '{}'::text[] NOT NULL,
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

CREATE TABLE platform.socket_io_attachments (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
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

CREATE TABLE production.lineage_link (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    part_group_id uuid NOT NULL,
    source_kind text NOT NULL,
    source_id uuid NOT NULL,
    cutting_job_id uuid NOT NULL,
    layout_candidate_id uuid NOT NULL,
    CONSTRAINT lineage_link_source_kind_check CHECK ((source_kind = ANY (ARRAY['lot'::text, 'part_group'::text])))
);

ALTER TABLE ONLY production.lineage_link FORCE ROW LEVEL SECURITY;

ALTER TABLE production.lineage_link OWNER TO shearpath_migrator;

CREATE TABLE production.part_group (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    work_order_id uuid NOT NULL,
    order_item_id uuid NOT NULL,
    state text NOT NULL,
    stock_item_id uuid NOT NULL,
    pieces integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    surplus boolean DEFAULT false NOT NULL,
    CONSTRAINT part_group_pieces_check CHECK ((pieces > 0)),
    CONSTRAINT part_group_state_check CHECK ((state = ANY (ARRAY['cut'::text, 'folded'::text])))
);

ALTER TABLE ONLY production.part_group FORCE ROW LEVEL SECURITY;

ALTER TABLE production.part_group OWNER TO shearpath_migrator;

CREATE TABLE production.production_report (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    lot_id uuid,
    sheets_consumed integer,
    consume_txn_id uuid NOT NULL,
    produce_txn_id uuid NOT NULL,
    scrap_txn_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_report_cut_check CHECK (((lot_id IS NULL) = (sheets_consumed IS NULL))),
    CONSTRAINT production_report_sheets_consumed_check CHECK ((sheets_consumed > 0))
);

ALTER TABLE ONLY production.production_report FORCE ROW LEVEL SECURITY;

ALTER TABLE production.production_report OWNER TO shearpath_migrator;

CREATE TABLE production.run (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operation text NOT NULL,
    cutting_job_id uuid NOT NULL,
    input_location_id uuid NOT NULL,
    output_location_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_part_group_id uuid,
    station_id uuid,
    CONSTRAINT run_operation_check CHECK ((operation = ANY (ARRAY['cut'::text, 'fold'::text, 'split'::text]))),
    CONSTRAINT run_source_part_group_check CHECK (((operation = ANY (ARRAY['fold'::text, 'split'::text])) = (source_part_group_id IS NOT NULL)))
);

ALTER TABLE ONLY production.run FORCE ROW LEVEL SECURITY;

ALTER TABLE production.run OWNER TO shearpath_migrator;

CREATE TABLE production.scrap (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    stock_item_id uuid NOT NULL,
    strips integer NOT NULL,
    geometry jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scrap_check CHECK (((jsonb_typeof(geometry) = 'array'::text) AND (jsonb_array_length(geometry) = strips))),
    CONSTRAINT scrap_strips_check CHECK ((strips > 0))
);

ALTER TABLE ONLY production.scrap FORCE ROW LEVEL SECURITY;

ALTER TABLE production.scrap OWNER TO shearpath_migrator;

CREATE TABLE production.station (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    input_location_id uuid NOT NULL,
    input_location_type text GENERATED ALWAYS AS ('station_input'::text) STORED NOT NULL,
    output_location_id uuid NOT NULL,
    output_location_type text GENERATED ALWAYS AS ('station_output'::text) STORED NOT NULL,
    operations text[] NOT NULL,
    CONSTRAINT station_code_check CHECK ((code ~ '^[a-z0-9][a-z0-9-]{0,62}$'::text)),
    CONSTRAINT station_name_check CHECK (((length(name) >= 1) AND (length(name) <= 200))),
    CONSTRAINT station_operations_check CHECK ((((operations = ARRAY['cut'::text]) OR (operations = ARRAY['fold'::text])) OR (operations = ARRAY['cut'::text, 'fold'::text])))
);

ALTER TABLE ONLY production.station FORCE ROW LEVEL SECURITY;

ALTER TABLE production.station OWNER TO shearpath_migrator;

CREATE TABLE production.surplus_disposition (
    workspace_id uuid DEFAULT platform.current_workspace_id() NOT NULL,
    part_group_id uuid NOT NULL,
    disposition text NOT NULL,
    decided_by_role text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_name text NOT NULL,
    decided_by_user_id uuid,
    CONSTRAINT surplus_disposition_decided_by_name_check CHECK (((length(decided_by_name) >= 1) AND (length(decided_by_name) <= 100))),
    CONSTRAINT surplus_disposition_decided_by_role_check CHECK ((decided_by_role = 'planner'::text)),
    CONSTRAINT surplus_disposition_disposition_check CHECK ((disposition = 'general_stock'::text))
);

ALTER TABLE ONLY production.surplus_disposition FORCE ROW LEVEL SECURITY;

ALTER TABLE production.surplus_disposition OWNER TO shearpath_migrator;

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);

ALTER TABLE public.schema_migrations OWNER TO shearpath_migrator;

ALTER TABLE ONLY platform.socket_io_attachments ALTER COLUMN id SET DEFAULT nextval('platform.socket_io_attachments_id_seq'::regclass);

ALTER TABLE ONLY auth.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);

ALTER TABLE ONLY auth.account
    ADD CONSTRAINT account_username_key UNIQUE (username);

ALTER TABLE ONLY auth.attempt
    ADD CONSTRAINT attempt_pkey PRIMARY KEY (id);

ALTER TABLE ONLY auth.membership
    ADD CONSTRAINT membership_pkey PRIMARY KEY (account_id, workspace_id);

ALTER TABLE ONLY auth.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);

ALTER TABLE ONLY auth.session
    ADD CONSTRAINT session_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY coordination.notification
    ADD CONSTRAINT notification_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY coordination.task
    ADD CONSTRAINT task_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY inventory.lot
    ADD CONSTRAINT lot_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY inventory.lot
    ADD CONSTRAINT lot_workspace_id_stock_item_id_key UNIQUE (workspace_id, stock_item_id);

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ledger.balance
    ADD CONSTRAINT balance_pkey PRIMARY KEY (workspace_id, item_id, location_id);

ALTER TABLE ONLY ledger.location
    ADD CONSTRAINT location_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ledger.location
    ADD CONSTRAINT location_workspace_id_code_key UNIQUE (workspace_id, code);

ALTER TABLE ONLY ledger.location
    ADD CONSTRAINT location_workspace_id_id_type_key UNIQUE (workspace_id, id, type);

ALTER TABLE ONLY ledger.stock_item
    ADD CONSTRAINT stock_item_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ledger.stock_line
    ADD CONSTRAINT stock_line_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ledger.stock_txn
    ADD CONSTRAINT stock_txn_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ledger.transfer
    ADD CONSTRAINT transfer_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ordering.external_id_map
    ADD CONSTRAINT external_id_map_workspace_id_source_system_kind_source_orde_key UNIQUE NULLS NOT DISTINCT (workspace_id, source_system, kind, source_order_id, source_line_id, source_revision);

ALTER TABLE ONLY ordering.import_batch
    ADD CONSTRAINT import_batch_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ordering.import_record
    ADD CONSTRAINT import_record_pkey PRIMARY KEY (workspace_id, import_id, "position");

ALTER TABLE ONLY ordering.order_item_revision
    ADD CONSTRAINT order_item_revision_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ordering.order_item_revision
    ADD CONSTRAINT order_item_revision_workspace_id_order_id_position_revision_key UNIQUE (workspace_id, order_id, "position", revision);

ALTER TABLE ONLY ordering.order_item_revision
    ADD CONSTRAINT order_item_revision_workspace_id_order_item_id_revision_key UNIQUE (workspace_id, order_item_id, revision);

ALTER TABLE ONLY ordering."order"
    ADD CONSTRAINT order_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY ordering.order_revision
    ADD CONSTRAINT order_revision_pkey PRIMARY KEY (workspace_id, order_id, revision);

ALTER TABLE ONLY planning.cutting_job
    ADD CONSTRAINT cutting_job_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY planning.cutting_profile_revision
    ADD CONSTRAINT cutting_profile_revision_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY planning.cutting_profile_revision
    ADD CONSTRAINT cutting_profile_revision_workspace_id_cutting_profile_id_re_key UNIQUE (workspace_id, cutting_profile_id, revision);

ALTER TABLE ONLY planning.layout_candidate
    ADD CONSTRAINT layout_candidate_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY planning.layout_candidate
    ADD CONSTRAINT layout_candidate_workspace_id_cutting_job_id_id_key UNIQUE (workspace_id, cutting_job_id, id);

ALTER TABLE ONLY planning.route_step
    ADD CONSTRAINT route_step_pkey PRIMARY KEY (workspace_id, work_order_revision_id, "position");

ALTER TABLE ONLY planning.solve_job
    ADD CONSTRAINT solve_job_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY planning.work_order_revision
    ADD CONSTRAINT work_order_revision_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY planning.work_order_revision
    ADD CONSTRAINT work_order_revision_workspace_id_cutting_job_id_position_re_key UNIQUE (workspace_id, cutting_job_id, "position", revision);

ALTER TABLE ONLY planning.work_order_revision
    ADD CONSTRAINT work_order_revision_workspace_id_work_order_id_revision_key UNIQUE (workspace_id, work_order_id, revision);

ALTER TABLE ONLY platform.consumer_checkpoint
    ADD CONSTRAINT consumer_checkpoint_pkey PRIMARY KEY (consumer);

ALTER TABLE ONLY platform.idempotency_key
    ADD CONSTRAINT idempotency_key_pkey PRIMARY KEY (workspace_id, key);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_publication_seq_key UNIQUE (publication_seq);

ALTER TABLE ONLY platform.socket_io_attachments
    ADD CONSTRAINT socket_io_attachments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY platform.workspace
    ADD CONSTRAINT workspace_pkey PRIMARY KEY (id);

ALTER TABLE ONLY production.lineage_link
    ADD CONSTRAINT lineage_link_pkey PRIMARY KEY (workspace_id, part_group_id, source_kind, source_id);

ALTER TABLE ONLY production.part_group
    ADD CONSTRAINT part_group_one_per_run_work_order_and_surplus UNIQUE (workspace_id, run_id, work_order_id, surplus);

ALTER TABLE ONLY production.part_group
    ADD CONSTRAINT part_group_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY production.part_group
    ADD CONSTRAINT part_group_workspace_id_stock_item_id_key UNIQUE (workspace_id, stock_item_id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_workspace_id_run_id_key UNIQUE (workspace_id, run_id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE production.run
    ADD CONSTRAINT run_station_check CHECK (((operation = 'split'::text) = (station_id IS NULL))) NOT VALID;

ALTER TABLE ONLY production.scrap
    ADD CONSTRAINT scrap_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY production.scrap
    ADD CONSTRAINT scrap_workspace_id_run_id_key UNIQUE (workspace_id, run_id);

ALTER TABLE ONLY production.scrap
    ADD CONSTRAINT scrap_workspace_id_stock_item_id_key UNIQUE (workspace_id, stock_item_id);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_code_key UNIQUE (workspace_id, code);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_input_location_id_key UNIQUE (workspace_id, input_location_id);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_output_location_id_key UNIQUE (workspace_id, output_location_id);

ALTER TABLE ONLY production.surplus_disposition
    ADD CONSTRAINT surplus_disposition_pkey PRIMARY KEY (workspace_id, part_group_id);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);

CREATE INDEX attempt_address_attempted_at_idx ON auth.attempt USING btree (address, attempted_at);

CREATE INDEX attempt_attempted_at_idx ON auth.attempt USING btree (attempted_at);

CREATE INDEX attempt_username_attempted_at_idx ON auth.attempt USING btree (username, attempted_at);

CREATE INDEX membership_workspace_id_idx ON auth.membership USING btree (workspace_id);

CREATE INDEX session_user_id_idx ON auth.session USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX session_workspace_id_idx ON auth.session USING btree (workspace_id);

CREATE INDEX notification_inbox ON coordination.notification USING btree (workspace_id, role, raised_at);

CREATE INDEX task_inbox ON coordination.task USING btree (workspace_id, role, created_at);

CREATE UNIQUE INDEX task_one_unresolved ON coordination.task USING btree (workspace_id, kind, subject_type, subject_id) WHERE (state <> 'resolved'::text);

CREATE INDEX reservation_lot ON inventory.reservation USING btree (workspace_id, lot_id);

CREATE INDEX stock_line_txn ON ledger.stock_line USING btree (workspace_id, txn_id);

CREATE INDEX external_id_map_internal ON ordering.external_id_map USING btree (workspace_id, internal_id);

CREATE UNIQUE INDEX order_revision_one_pending ON ordering.order_revision USING btree (workspace_id, order_id) WHERE (status = 'pending_approval'::text);

CREATE UNIQUE INDEX solve_job_one_open ON planning.solve_job USING btree (workspace_id, cutting_job_id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE INDEX solve_job_open ON planning.solve_job USING btree (created_at) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE INDEX work_order_revision_order_item ON planning.work_order_revision USING btree (workspace_id, order_item_id);

CREATE INDEX outbox_event_topics ON platform.outbox_event USING gin (topics);

CREATE INDEX outbox_event_unnumbered ON platform.outbox_event USING btree (id) WHERE (publication_seq IS NULL);

CREATE INDEX outbox_event_workspace_seq ON platform.outbox_event USING btree (workspace_id, publication_seq);

CREATE UNIQUE INDEX run_one_cut_per_cutting_job ON production.run USING btree (workspace_id, cutting_job_id) WHERE (operation = 'cut'::text);

CREATE UNIQUE INDEX run_one_fold_per_part_group ON production.run USING btree (workspace_id, source_part_group_id) WHERE (operation = 'fold'::text);

CREATE UNIQUE INDEX run_one_split_per_part_group ON production.run USING btree (workspace_id, source_part_group_id) WHERE (operation = 'split'::text);

ALTER TABLE ONLY auth.membership
    ADD CONSTRAINT membership_account_id_fkey FOREIGN KEY (account_id) REFERENCES auth.account(id);

ALTER TABLE ONLY auth.membership
    ADD CONSTRAINT membership_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY auth.session
    ADD CONSTRAINT session_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.account(id) ON DELETE CASCADE;

ALTER TABLE ONLY auth.session
    ADD CONSTRAINT session_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY coordination.notification
    ADD CONSTRAINT notification_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY coordination.task
    ADD CONSTRAINT task_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY inventory.lot
    ADD CONSTRAINT lot_workspace_id_location_id_fkey FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY inventory.lot
    ADD CONSTRAINT lot_workspace_id_stock_item_id_fkey FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_workspace_id_lot_id_fkey FOREIGN KEY (workspace_id, lot_id) REFERENCES inventory.lot(workspace_id, id);

ALTER TABLE ONLY inventory.reservation
    ADD CONSTRAINT reservation_workspace_id_transfer_id_fkey FOREIGN KEY (workspace_id, transfer_id) REFERENCES ledger.transfer(workspace_id, id);

ALTER TABLE ONLY ledger.balance
    ADD CONSTRAINT balance_workspace_id_item_id_fkey FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY ledger.balance
    ADD CONSTRAINT balance_workspace_id_location_id_fkey FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY ledger.location
    ADD CONSTRAINT location_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY ledger.stock_item
    ADD CONSTRAINT stock_item_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY ledger.stock_line
    ADD CONSTRAINT stock_line_workspace_id_item_id_fkey FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY ledger.stock_line
    ADD CONSTRAINT stock_line_workspace_id_location_id_fkey FOREIGN KEY (workspace_id, location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY ledger.stock_line
    ADD CONSTRAINT stock_line_workspace_id_txn_id_fkey FOREIGN KEY (workspace_id, txn_id) REFERENCES ledger.stock_txn(workspace_id, id);

ALTER TABLE ONLY ledger.stock_txn
    ADD CONSTRAINT stock_txn_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY ledger.stock_txn
    ADD CONSTRAINT stock_txn_workspace_id_transfer_id_fkey FOREIGN KEY (workspace_id, transfer_id) REFERENCES ledger.transfer(workspace_id, id);

ALTER TABLE ONLY ledger.transfer
    ADD CONSTRAINT transfer_workspace_id_from_location_id_fkey FOREIGN KEY (workspace_id, from_location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY ledger.transfer
    ADD CONSTRAINT transfer_workspace_id_item_id_fkey FOREIGN KEY (workspace_id, item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY ledger.transfer
    ADD CONSTRAINT transfer_workspace_id_to_location_id_fkey FOREIGN KEY (workspace_id, to_location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY ledger.transfer
    ADD CONSTRAINT transfer_workspace_id_transit_location_id_fkey FOREIGN KEY (workspace_id, transit_location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY ordering.external_id_map
    ADD CONSTRAINT external_id_map_workspace_id_import_id_fkey FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch(workspace_id, id);

ALTER TABLE ONLY ordering.import_batch
    ADD CONSTRAINT import_batch_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY ordering.import_record
    ADD CONSTRAINT import_record_workspace_id_import_id_fkey FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch(workspace_id, id);

ALTER TABLE ONLY ordering.import_record
    ADD CONSTRAINT import_record_workspace_id_order_id_fkey FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order"(workspace_id, id);

ALTER TABLE ONLY ordering.order_item_revision
    ADD CONSTRAINT order_item_revision_workspace_id_order_id_fkey FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order"(workspace_id, id);

ALTER TABLE ONLY ordering.order_revision
    ADD CONSTRAINT order_revision_workspace_id_import_id_fkey FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch(workspace_id, id);

ALTER TABLE ONLY ordering.order_revision
    ADD CONSTRAINT order_revision_workspace_id_order_id_fkey FOREIGN KEY (workspace_id, order_id) REFERENCES ordering."order"(workspace_id, id);

ALTER TABLE ONLY ordering."order"
    ADD CONSTRAINT order_workspace_id_import_id_fkey FOREIGN KEY (workspace_id, import_id) REFERENCES ordering.import_batch(workspace_id, id);

ALTER TABLE ONLY planning.cutting_job
    ADD CONSTRAINT cutting_job_workspace_id_cutting_profile_revision_id_fkey FOREIGN KEY (workspace_id, cutting_profile_revision_id) REFERENCES planning.cutting_profile_revision(workspace_id, id);

ALTER TABLE ONLY planning.cutting_job
    ADD CONSTRAINT cutting_job_workspace_id_id_released_candidate_id_fkey FOREIGN KEY (workspace_id, id, released_candidate_id) REFERENCES planning.layout_candidate(workspace_id, cutting_job_id, id);

ALTER TABLE ONLY planning.cutting_profile_revision
    ADD CONSTRAINT cutting_profile_revision_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY planning.layout_candidate
    ADD CONSTRAINT layout_candidate_workspace_id_cutting_job_id_fkey FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job(workspace_id, id);

ALTER TABLE ONLY planning.route_step
    ADD CONSTRAINT route_step_workspace_id_work_order_revision_id_fkey FOREIGN KEY (workspace_id, work_order_revision_id) REFERENCES planning.work_order_revision(workspace_id, id);

ALTER TABLE ONLY planning.solve_job
    ADD CONSTRAINT solve_job_workspace_id_cutting_job_id_candidate_id_fkey FOREIGN KEY (workspace_id, cutting_job_id, candidate_id) REFERENCES planning.layout_candidate(workspace_id, cutting_job_id, id);

ALTER TABLE ONLY planning.solve_job
    ADD CONSTRAINT solve_job_workspace_id_cutting_job_id_fkey FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job(workspace_id, id);

ALTER TABLE ONLY planning.work_order_revision
    ADD CONSTRAINT work_order_revision_workspace_id_cutting_job_id_fkey FOREIGN KEY (workspace_id, cutting_job_id) REFERENCES planning.cutting_job(workspace_id, id);

ALTER TABLE ONLY platform.idempotency_key
    ADD CONSTRAINT idempotency_key_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY platform.outbox_event
    ADD CONSTRAINT outbox_event_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY production.lineage_link
    ADD CONSTRAINT lineage_link_workspace_id_part_group_id_fkey FOREIGN KEY (workspace_id, part_group_id) REFERENCES production.part_group(workspace_id, id);

ALTER TABLE ONLY production.part_group
    ADD CONSTRAINT part_group_workspace_id_run_id_fkey FOREIGN KEY (workspace_id, run_id) REFERENCES production.run(workspace_id, id);

ALTER TABLE ONLY production.part_group
    ADD CONSTRAINT part_group_workspace_id_stock_item_id_fkey FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_workspace_id_consume_txn_id_fkey FOREIGN KEY (workspace_id, consume_txn_id) REFERENCES ledger.stock_txn(workspace_id, id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_workspace_id_produce_txn_id_fkey FOREIGN KEY (workspace_id, produce_txn_id) REFERENCES ledger.stock_txn(workspace_id, id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_workspace_id_run_id_fkey FOREIGN KEY (workspace_id, run_id) REFERENCES production.run(workspace_id, id);

ALTER TABLE ONLY production.production_report
    ADD CONSTRAINT production_report_workspace_id_scrap_txn_id_fkey FOREIGN KEY (workspace_id, scrap_txn_id) REFERENCES ledger.stock_txn(workspace_id, id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_workspace_id_input_location_id_fkey FOREIGN KEY (workspace_id, input_location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_workspace_id_output_location_id_fkey FOREIGN KEY (workspace_id, output_location_id) REFERENCES ledger.location(workspace_id, id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_workspace_id_source_part_group_id_fkey FOREIGN KEY (workspace_id, source_part_group_id) REFERENCES production.part_group(workspace_id, id);

ALTER TABLE ONLY production.run
    ADD CONSTRAINT run_workspace_id_station_id_fkey FOREIGN KEY (workspace_id, station_id) REFERENCES production.station(workspace_id, id);

ALTER TABLE ONLY production.scrap
    ADD CONSTRAINT scrap_workspace_id_run_id_fkey FOREIGN KEY (workspace_id, run_id) REFERENCES production.run(workspace_id, id);

ALTER TABLE ONLY production.scrap
    ADD CONSTRAINT scrap_workspace_id_stock_item_id_fkey FOREIGN KEY (workspace_id, stock_item_id) REFERENCES ledger.stock_item(workspace_id, id);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES platform.workspace(id);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_input_location_id_input_location_type_fkey FOREIGN KEY (workspace_id, input_location_id, input_location_type) REFERENCES ledger.location(workspace_id, id, type);

ALTER TABLE ONLY production.station
    ADD CONSTRAINT station_workspace_id_output_location_id_output_location_ty_fkey FOREIGN KEY (workspace_id, output_location_id, output_location_type) REFERENCES ledger.location(workspace_id, id, type);

ALTER TABLE ONLY production.surplus_disposition
    ADD CONSTRAINT surplus_disposition_workspace_id_part_group_id_fkey FOREIGN KEY (workspace_id, part_group_id) REFERENCES production.part_group(workspace_id, id);

CREATE POLICY auth_service ON auth.membership TO shearpath_auth USING (true);

CREATE POLICY auth_service ON auth.session TO shearpath_auth USING (true);

ALTER TABLE auth.membership ENABLE ROW LEVEL SECURITY;

ALTER TABLE auth.session ENABLE ROW LEVEL SECURITY;

ALTER TABLE coordination.notification ENABLE ROW LEVEL SECURITY;

ALTER TABLE coordination.task ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON coordination.notification USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON coordination.task USING ((workspace_id = platform.current_workspace_id()));

ALTER TABLE inventory.lot ENABLE ROW LEVEL SECURITY;

ALTER TABLE inventory.reservation ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON inventory.lot USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON inventory.reservation USING ((workspace_id = platform.current_workspace_id()));

ALTER TABLE ledger.balance ENABLE ROW LEVEL SECURITY;

ALTER TABLE ledger.location ENABLE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_item ENABLE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_line ENABLE ROW LEVEL SECURITY;

ALTER TABLE ledger.stock_txn ENABLE ROW LEVEL SECURITY;

ALTER TABLE ledger.transfer ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON ledger.balance USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ledger.location USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ledger.stock_item USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ledger.stock_line USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ledger.stock_txn USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ledger.transfer USING ((workspace_id = platform.current_workspace_id()));

ALTER TABLE ordering.external_id_map ENABLE ROW LEVEL SECURITY;

ALTER TABLE ordering.import_batch ENABLE ROW LEVEL SECURITY;

ALTER TABLE ordering.import_record ENABLE ROW LEVEL SECURITY;

ALTER TABLE ordering."order" ENABLE ROW LEVEL SECURITY;

ALTER TABLE ordering.order_item_revision ENABLE ROW LEVEL SECURITY;

ALTER TABLE ordering.order_revision ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON ordering.external_id_map USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ordering.import_batch USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ordering.import_record USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ordering."order" USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ordering.order_item_revision USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON ordering.order_revision USING ((workspace_id = platform.current_workspace_id()));

ALTER TABLE planning.cutting_job ENABLE ROW LEVEL SECURITY;

ALTER TABLE planning.cutting_profile_revision ENABLE ROW LEVEL SECURITY;

ALTER TABLE planning.layout_candidate ENABLE ROW LEVEL SECURITY;

ALTER TABLE planning.route_step ENABLE ROW LEVEL SECURITY;

ALTER TABLE planning.solve_job ENABLE ROW LEVEL SECURITY;

CREATE POLICY solver_queue ON planning.solve_job TO shearpath_solver USING (true);

ALTER TABLE planning.work_order_revision ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON planning.cutting_job USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON planning.cutting_profile_revision USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON planning.layout_candidate USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON planning.route_step USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON planning.solve_job USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON planning.work_order_revision USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY demo_visible ON platform.workspace FOR SELECT TO shearpath_app USING ((fictional AND (retired_at IS NULL)));

ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;

ALTER TABLE platform.outbox_event ENABLE ROW LEVEL SECURITY;

CREATE POLICY outbox_publisher ON platform.outbox_event TO shearpath_events USING (true);

CREATE POLICY solver_retired ON platform.workspace FOR SELECT TO shearpath_solver USING (true);

ALTER TABLE platform.workspace ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON platform.idempotency_key USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON platform.outbox_event USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON platform.workspace USING ((id = platform.current_workspace_id()));

ALTER TABLE production.lineage_link ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.part_group ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.production_report ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.run ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.scrap ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.station ENABLE ROW LEVEL SECURITY;

ALTER TABLE production.surplus_disposition ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_isolation ON production.lineage_link USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.part_group USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.production_report USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.run USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.scrap USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.station USING ((workspace_id = platform.current_workspace_id()));

CREATE POLICY workspace_isolation ON production.surplus_disposition USING ((workspace_id = platform.current_workspace_id()));

GRANT USAGE ON SCHEMA auth TO shearpath_readonly;
GRANT USAGE ON SCHEMA auth TO shearpath_auth;

GRANT USAGE ON SCHEMA coordination TO shearpath_app;
GRANT USAGE ON SCHEMA coordination TO shearpath_readonly;

GRANT USAGE ON SCHEMA inventory TO shearpath_app;
GRANT USAGE ON SCHEMA inventory TO shearpath_readonly;

GRANT USAGE ON SCHEMA ledger TO shearpath_app;
GRANT USAGE ON SCHEMA ledger TO shearpath_readonly;

GRANT USAGE ON SCHEMA ordering TO shearpath_app;
GRANT USAGE ON SCHEMA ordering TO shearpath_readonly;

GRANT USAGE ON SCHEMA planning TO shearpath_app;
GRANT USAGE ON SCHEMA planning TO shearpath_readonly;
GRANT USAGE ON SCHEMA planning TO shearpath_solver;

GRANT USAGE ON SCHEMA platform TO shearpath_app;
GRANT USAGE ON SCHEMA platform TO shearpath_events;
GRANT USAGE ON SCHEMA platform TO shearpath_readonly;
GRANT USAGE ON SCHEMA platform TO shearpath_solver;
GRANT USAGE ON SCHEMA platform TO shearpath_auth;

GRANT USAGE ON SCHEMA production TO shearpath_app;
GRANT USAGE ON SCHEMA production TO shearpath_readonly;

GRANT CREATE ON SCHEMA public TO shearpath_migrator;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.account TO shearpath_auth;
GRANT SELECT ON TABLE auth.account TO shearpath_readonly;

GRANT SELECT,INSERT,DELETE ON TABLE auth.attempt TO shearpath_auth;
GRANT SELECT ON TABLE auth.attempt TO shearpath_readonly;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.membership TO shearpath_auth;
GRANT SELECT ON TABLE auth.membership TO shearpath_readonly;

GRANT SELECT ON TABLE auth.session TO shearpath_readonly;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.session TO shearpath_auth;

GRANT SELECT ON TABLE coordination.notification TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE coordination.notification TO shearpath_app;

GRANT SELECT ON TABLE coordination.task TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(state) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(claimed_by_role) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(claimed_by_name) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(claimed_at) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(resolved_at) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(resolution) ON TABLE coordination.task TO shearpath_app;

GRANT UPDATE(claimed_by_user_id) ON TABLE coordination.task TO shearpath_app;

GRANT SELECT ON TABLE inventory.lot TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE inventory.lot TO shearpath_app;

GRANT UPDATE(on_hand) ON TABLE inventory.lot TO shearpath_app;

GRANT UPDATE(reserved) ON TABLE inventory.lot TO shearpath_app;

GRANT SELECT ON TABLE inventory.reservation TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE inventory.reservation TO shearpath_app;

GRANT UPDATE(state) ON TABLE inventory.reservation TO shearpath_app;

GRANT UPDATE(ended_at) ON TABLE inventory.reservation TO shearpath_app;

GRANT UPDATE(transfer_id) ON TABLE inventory.reservation TO shearpath_app;

GRANT SELECT ON TABLE ledger.balance TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ledger.balance TO shearpath_app;

GRANT UPDATE(quantity) ON TABLE ledger.balance TO shearpath_app;

GRANT SELECT ON TABLE ledger.location TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ledger.location TO shearpath_app;

GRANT SELECT ON TABLE ledger.stock_item TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ledger.stock_item TO shearpath_app;

GRANT SELECT ON TABLE ledger.stock_line TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ledger.stock_line TO shearpath_app;

GRANT SELECT ON TABLE ledger.stock_txn TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ledger.stock_txn TO shearpath_app;

GRANT SELECT,INSERT ON TABLE ledger.transfer TO shearpath_app;
GRANT SELECT ON TABLE ledger.transfer TO shearpath_readonly;

GRANT UPDATE(state) ON TABLE ledger.transfer TO shearpath_app;

GRANT UPDATE(received_quantity) ON TABLE ledger.transfer TO shearpath_app;

GRANT UPDATE(dispatched_at) ON TABLE ledger.transfer TO shearpath_app;

GRANT SELECT ON TABLE ordering.external_id_map TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering.external_id_map TO shearpath_app;

GRANT SELECT ON TABLE ordering.import_batch TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering.import_batch TO shearpath_app;

GRANT SELECT ON TABLE ordering.import_record TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering.import_record TO shearpath_app;

GRANT SELECT ON TABLE ordering."order" TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering."order" TO shearpath_app;

GRANT UPDATE(status) ON TABLE ordering."order" TO shearpath_app;

GRANT UPDATE(decided_at) ON TABLE ordering."order" TO shearpath_app;

GRANT UPDATE(decision_note) ON TABLE ordering."order" TO shearpath_app;

GRANT SELECT ON TABLE ordering.order_item_revision TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering.order_item_revision TO shearpath_app;

GRANT SELECT ON TABLE ordering.order_revision TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE ordering.order_revision TO shearpath_app;

GRANT UPDATE(status) ON TABLE ordering.order_revision TO shearpath_app;

GRANT UPDATE(decided_at) ON TABLE ordering.order_revision TO shearpath_app;

GRANT UPDATE(decision_note) ON TABLE ordering.order_revision TO shearpath_app;

GRANT SELECT ON TABLE planning.cutting_job TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.cutting_job TO shearpath_app;

GRANT SELECT(workspace_id) ON TABLE planning.cutting_job TO shearpath_solver;

GRANT SELECT(id) ON TABLE planning.cutting_job TO shearpath_solver;

GRANT UPDATE(status) ON TABLE planning.cutting_job TO shearpath_app;
GRANT SELECT(status) ON TABLE planning.cutting_job TO shearpath_solver;

GRANT UPDATE(released_candidate_id) ON TABLE planning.cutting_job TO shearpath_app;

GRANT UPDATE(released_at) ON TABLE planning.cutting_job TO shearpath_app;

GRANT UPDATE(reservation_id) ON TABLE planning.cutting_job TO shearpath_app;

GRANT UPDATE(reservation_refusal) ON TABLE planning.cutting_job TO shearpath_app;

GRANT SELECT ON TABLE planning.cutting_profile_revision TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.cutting_profile_revision TO shearpath_app;

GRANT SELECT ON TABLE planning.layout_candidate TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.layout_candidate TO shearpath_app;
GRANT SELECT,INSERT ON TABLE planning.layout_candidate TO shearpath_solver;

GRANT SELECT ON TABLE planning.route_step TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.route_step TO shearpath_app;

GRANT SELECT ON TABLE planning.solve_job TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.solve_job TO shearpath_app;
GRANT SELECT ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(state) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(attempts) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(attempt_token) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(lease_expires_at) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(candidate_id) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(stop_reason) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(solver_commit) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(failure) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(finished_at) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(run_seconds) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(first_layout_seconds) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(memory_limit_mb) ON TABLE planning.solve_job TO shearpath_solver;

GRANT UPDATE(peak_memory_mb) ON TABLE planning.solve_job TO shearpath_solver;

GRANT SELECT ON TABLE planning.work_order_revision TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE planning.work_order_revision TO shearpath_app;

GRANT SELECT ON TABLE platform.consumer_checkpoint TO shearpath_events;
GRANT SELECT ON TABLE platform.consumer_checkpoint TO shearpath_readonly;

GRANT UPDATE(publication_seq) ON TABLE platform.consumer_checkpoint TO shearpath_events;

GRANT SELECT,INSERT ON TABLE platform.idempotency_key TO shearpath_app;
GRANT SELECT ON TABLE platform.idempotency_key TO shearpath_readonly;

GRANT SELECT,INSERT ON TABLE platform.outbox_event TO shearpath_app;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_events;
GRANT SELECT ON TABLE platform.outbox_event TO shearpath_readonly;
GRANT INSERT ON TABLE platform.outbox_event TO shearpath_solver;
GRANT INSERT ON TABLE platform.outbox_event TO shearpath_auth;

GRANT UPDATE(publication_seq) ON TABLE platform.outbox_event TO shearpath_events;

GRANT SELECT,INSERT,DELETE ON TABLE platform.socket_io_attachments TO shearpath_app;
GRANT SELECT ON TABLE platform.socket_io_attachments TO shearpath_readonly;

GRANT USAGE ON SEQUENCE platform.socket_io_attachments_id_seq TO shearpath_app;

GRANT SELECT,INSERT ON TABLE platform.workspace TO shearpath_app;
GRANT SELECT ON TABLE platform.workspace TO shearpath_readonly;

GRANT SELECT(id) ON TABLE platform.workspace TO shearpath_solver;

GRANT UPDATE(retired_at) ON TABLE platform.workspace TO shearpath_app;
GRANT SELECT(retired_at) ON TABLE platform.workspace TO shearpath_solver;

GRANT SELECT ON TABLE production.lineage_link TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.lineage_link TO shearpath_app;

GRANT SELECT ON TABLE production.part_group TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.part_group TO shearpath_app;

GRANT SELECT ON TABLE production.production_report TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.production_report TO shearpath_app;

GRANT SELECT ON TABLE production.run TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.run TO shearpath_app;

GRANT SELECT ON TABLE production.scrap TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.scrap TO shearpath_app;

GRANT SELECT ON TABLE production.station TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.station TO shearpath_app;

GRANT SELECT ON TABLE production.surplus_disposition TO shearpath_readonly;
GRANT SELECT,INSERT ON TABLE production.surplus_disposition TO shearpath_app;

GRANT SELECT ON TABLE public.schema_migrations TO shearpath_app;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_events;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_readonly;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_solver;
GRANT SELECT ON TABLE public.schema_migrations TO shearpath_auth;
