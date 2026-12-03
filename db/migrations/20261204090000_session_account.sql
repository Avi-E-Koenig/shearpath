-- migrate:up

-- A signed-in session belongs to an account (#180). Sessions with a user id but no account can only
-- be test leftovers, since nobody could sign in before this migration; they are revoked sessions
-- of nobody, so they go. Deleting an account takes its sessions with it.
DELETE FROM auth.session s
WHERE s.user_id IS NOT NULL AND NOT EXISTS (SELECT FROM auth.account a WHERE a.id = s.user_id);

ALTER TABLE auth.session
  ADD CONSTRAINT session_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.account (id) ON DELETE CASCADE;

-- Revoking an account's sessions (sign-out everywhere, a disabled account) finds them by user.
CREATE INDEX session_user_id_idx ON auth.session (user_id) WHERE user_id IS NOT NULL;

-- migrate:down

DROP INDEX auth.session_user_id_idx;
ALTER TABLE auth.session DROP CONSTRAINT session_user_id_fkey;
