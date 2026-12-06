-- migrate:up

-- What the attempt that ended a solve job measured (#124), on done and failed jobs alike: its run
-- time and time to the first layout on the worker's clock, the memory limit it ran under, and the
-- solver process's peak resident memory. The peak is the kernel's high-water mark (VmHWM) sampled
-- while the solver ran, so it is a floor, not an exact figure; it is null when the solver ran under
-- a wrapper whose memory would be measured instead. Jobs that never ran, or that ended before these
-- were recorded, keep nulls.
ALTER TABLE planning.solve_job
  ADD COLUMN run_seconds numeric(9, 3) CHECK (run_seconds >= 0),
  ADD COLUMN first_layout_seconds numeric(9, 3)
    CONSTRAINT solve_job_first_layout_seconds_check CHECK (first_layout_seconds >= 0 AND first_layout_seconds <= run_seconds),
  ADD COLUMN memory_limit_mb integer CHECK (memory_limit_mb > 0),
  ADD COLUMN peak_memory_mb integer CHECK (peak_memory_mb >= 0);

-- The worker settles the job, so it writes them; its table-wide SELECT already covers them.
GRANT UPDATE (run_seconds, first_layout_seconds, memory_limit_mb, peak_memory_mb) ON planning.solve_job TO shearpath_solver;

-- migrate:down

-- Dropping a column drops its grants with it.

ALTER TABLE planning.solve_job
  DROP COLUMN peak_memory_mb,
  DROP COLUMN memory_limit_mb,
  DROP COLUMN first_layout_seconds,
  DROP COLUMN run_seconds;
