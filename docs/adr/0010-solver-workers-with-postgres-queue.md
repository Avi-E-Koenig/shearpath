---
status: accepted
---
# Solves run in solver worker containers fed by a PostgreSQL job queue

The API never runs the solver. It inserts a solve job into a queue table in PostgreSQL, in the same transaction as the request that needs it. Solver worker containers claim jobs and run each one as a separate PackingSolver child process with its own memory limit, time limit and quiet-period stop. Each worker runs several solves at once, and more workers can be added, all claiming from the same queue. We chose this over starting a container per solve because that needs the Docker socket inside the stack, which grants root-level control of the host and isn't allowed everywhere. We chose it over a message broker because PostgreSQL already holds the data, so the job and the request that created it commit together, with no second system to keep consistent.

## How it works

- **Claiming a job.** A worker takes the oldest queued job with `SELECT … FOR UPDATE SKIP LOCKED`, so each job goes to exactly one worker without workers blocking each other.
- **Crash recovery.** The worker marks the job running with a lease, and renews the lease while the solve runs. A job whose lease expires, because its worker crashed or lost its connection, is returned to the queue. Retries are capped, and a job that keeps failing is marked failed.
- **Attempt ownership.** Every claim issues a new attempt token. Renewing the lease and saving the result are conditional updates that match the current token, so a worker whose lease expired, and whose job another worker has since claimed, can neither renew nor publish. The candidate, the job's completion and the outbox event commit in one transaction, or not at all.
- **Parallel solves.**
  - Each worker runs up to `SOLVER_CONCURRENCY` solves at once, defaulting to the number of physical cores it is given.
  - More capacity comes from more replicas (`docker compose up --scale solver-worker=N`), sized so that total solves don't exceed physical cores. Above that, each solve slows by about 2× ([packaging spike](../../spikes/solver-packaging/README.md), E3).
- **Per-solve limits.**
  - Memory is capped per child process: 1 GiB by default, 2 GiB for unlimited stages or long background runs.
  - The worker container's own limits cap its total.
  - Time is bounded by the quiet-period stop and a hard cap, both set per request.
- **Results.** Every ending (normal, quiet-period stop, timeout, out of memory) keeps the best certificate that passes independent validation ([ADR 0005](0005-solver-behind-validated-adapter.md)), and records the stop reason, the solver commit and the settings used. Completion is announced through the outbox ([ADR 0006](0006-transactional-outbox.md)), so the API and UI react to an event, not by polling the worker.

## Considered options

- **One container per solve via a socket-owning sidecar.** Parallel by design with the strongest isolation, but the Docker socket stays on the host and some hosts forbid it.
- **Worker plus a dedicated broker (Redis, RabbitMQ).** One more service to run, and jobs could drift from the database transaction that created them. No gain at this scale.
- **Solve inside the API process.** Simplest, but heavy solves would slow API requests, and it breaks ADR 0005's isolation.

## Consequences

- The queue table and job states are part of the Planning context's schema.
- Workers are stateless and can be restarted or scaled at any time. A job lost mid-solve is retried.
- Process-level limits isolate less than containers. A solver bug could affect its siblings in the same worker, but the worker's container limits contain the damage.
- If solve volume ever outgrows PostgreSQL as a queue, the queue can move behind the same job interface without changing callers.
