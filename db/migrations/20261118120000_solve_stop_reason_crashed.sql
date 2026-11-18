-- migrate:up

-- A solver that crashes after writing a layout keeps it, if it passes validation (ADR 0010: every
-- ending keeps the best certificate that passes independent validation), with the stop reason
-- 'crashed'.
ALTER TABLE planning.solve_job DROP CONSTRAINT solve_job_stop_reason_check;
ALTER TABLE planning.solve_job ADD CONSTRAINT solve_job_stop_reason_check
  CHECK (stop_reason IN ('finished', 'quiet-period', 'time-limit', 'memory-limit', 'crashed'));

-- migrate:down
-- Fails while any solve job records 'crashed'; set those to 'memory-limit' first to roll back.

ALTER TABLE planning.solve_job DROP CONSTRAINT solve_job_stop_reason_check;
ALTER TABLE planning.solve_job ADD CONSTRAINT solve_job_stop_reason_check
  CHECK (stop_reason IN ('finished', 'quiet-period', 'time-limit', 'memory-limit'));
