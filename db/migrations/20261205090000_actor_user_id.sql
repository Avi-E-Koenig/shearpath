-- migrate:up

-- What a signed-in person does records them beside the role (#183). The user id is the account's,
-- and empty for a demo visitor; the name is the account's display name then, or the demo role's
-- fictional person. No foreign key to auth.account: history keeps who acted whatever becomes of
-- the account, and the business contexts don't reach into the auth schema.
-- The down step loses data (ADR 0019): every user id recorded beside a claim or a surplus decision,
-- and the surplus decisions' names.

ALTER TABLE coordination.task ADD COLUMN claimed_by_user_id uuid;
ALTER TABLE coordination.task ADD CONSTRAINT task_claimed_by_user_check CHECK (claimed_by_user_id IS NULL OR claimed_at IS NOT NULL);
GRANT UPDATE (claimed_by_user_id) ON coordination.task TO shearpath_app;

-- Every surplus decision so far was the demo planner's. The migrator is NOBYPASSRLS, so the
-- backfill lifts FORCE for its own statement only.
ALTER TABLE production.surplus_disposition ADD COLUMN decided_by_name text;
ALTER TABLE production.surplus_disposition NO FORCE ROW LEVEL SECURITY;
UPDATE production.surplus_disposition SET decided_by_name = 'Dana';
ALTER TABLE production.surplus_disposition FORCE ROW LEVEL SECURITY;
ALTER TABLE production.surplus_disposition ALTER COLUMN decided_by_name SET NOT NULL;
ALTER TABLE production.surplus_disposition
  ADD CONSTRAINT surplus_disposition_decided_by_name_check CHECK (length(decided_by_name) BETWEEN 1 AND 100);
ALTER TABLE production.surplus_disposition ADD COLUMN decided_by_user_id uuid;

-- migrate:down
-- Loses data: the user ids beside claims and surplus decisions, and the decisions' names.

ALTER TABLE production.surplus_disposition DROP COLUMN decided_by_user_id;
ALTER TABLE production.surplus_disposition DROP COLUMN decided_by_name;
REVOKE UPDATE (claimed_by_user_id) ON coordination.task FROM shearpath_app;
ALTER TABLE coordination.task DROP CONSTRAINT task_claimed_by_user_check;
ALTER TABLE coordination.task DROP COLUMN claimed_by_user_id;
