---
status: accepted
---
# The whole stack runs in Docker, and the hosting choice is deferred

Every part of Shearpath runs in Docker under one Compose file: API, PostgreSQL, frontend and the layout solver. The stack makes no assumptions about where Docker runs, so a laptop, a VM or a managed container platform all work. Choosing a host is deferred until the project goes commercial; that will be a deliberate migration, not a rewrite. We chose this over committing to a host now because nothing yet depends on one, and every host-specific service we adopted early would have to be undone later.

The [packaging spike](../../spikes/solver-packaging/README.md) showed the solver fits this. It is a 129 MB image with only standard C/C++ libraries, a single-threaded process per solve, and at most a few hundred MiB per run with the quiet-period stop.

## Rules that keep the move cheap

- Configuration comes from environment variables. Data lives in named volumes. Logs go to stdout.
- No host-specific services: no managed queues, object storage or identity. Anything like that runs as a container or is skipped.
- `docker compose up` brings up a working stack on a fresh machine. Amended (#34): solver-worker's image copies PackingSolver from a private GHCR package, so a fresh machine logs in to `ghcr.io` once (read:packages) before the first build; the README shows how.
- Schema migrations are not a service and never run on startup. A person applies them to each environment ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)). On a fresh machine, the first migration is one documented command before `docker compose up`.

## How solves run

Starting one container per solve would need the Docker socket inside the stack, which grants root-level control of the host and isn't allowed on every host. Instead, solver worker containers take jobs from a PostgreSQL queue and run each solve as a child process with its own limits, several at a time, scaled by adding workers ([ADR 0010](0010-solver-workers-with-postgres-queue.md)).

## Considered options

- **Commit to a host now** (self-hosted VM or a managed platform). Gains nothing yet, and adds a decision we'd likely revisit.
- **Serverless functions.** Can't run a native binary with minutes-long solves.
- **One container per solve via the Docker socket.** Strongest isolation, but the socket is a security hole and isn't portable across hosts.

## Consequences

- Development, the demo and any early deployment use the same Compose file.
- Every way a solve can end (normal, timeout, out of memory, quiet-period stop) keeps the best valid layout and records why the run ended.
- When a host is chosen, a new ADR records it and checks the host's limits against these needs: run time, memory, child processes, persistent volumes.
- Issue #26, step 6 (deploy and repeat the spike's call on the target host) shrinks to "runs under Compose". It is checked by the walking skeleton.
