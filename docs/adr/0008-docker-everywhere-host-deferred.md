---
status: accepted
---
# The whole stack runs in Docker, and the hosting choice is deferred

Every part of Shearpath runs in Docker under one Compose file: API, PostgreSQL, frontend and the layout solver. The stack makes no assumptions about where Docker runs, so a laptop, a VM or a managed container platform all work. Choosing a host is deferred until the project goes commercial; that will be a deliberate migration, not a rewrite. We chose this over committing to a host now because nothing yet depends on one, and every host-specific service we adopted early would have to be undone later.

The [packaging spike](../../spikes/solver-packaging/README.md) showed the solver fits this. It is a 129 MB image with only standard C/C++ libraries, a single-threaded process per solve, and at most a few hundred MiB per run with the quiet-period stop.

## Rules that keep the move cheap

- Configuration comes from environment variables. Data lives in named volumes. Logs go to stdout.
- No host-specific services: no managed queues, object storage or identity. Anything like that runs as a container or is skipped.
- `docker compose up` brings up a working stack on a fresh machine.

## How solves run (proposed, settled in the HLD, [#33](https://github.com/Avi-E-Koenig/shearpath/issues/33))

Starting one container per solve would need the Docker socket inside the stack, which grants root-level control of the host and isn't allowed on every host. The proposed alternative is **a solver worker container**:

- It holds the PackingSolver binary, takes solve jobs from a queue in PostgreSQL, and runs each solve as a child process.
- Each solve gets its own memory limit, time limit and quiet-period stop.
- Default per solve: 1 GiB memory, or 2 GiB for unlimited stages and long background runs.
- The worker's own container limits cap the total.
- It runs no more solves at once than the host has physical cores, and queues the rest. Above that, each solve slows by about 2× (spike, E3).

## Considered options

- **Commit to a host now** (self-hosted VM or a managed platform). Gains nothing yet, and adds a decision we'd likely revisit.
- **Serverless functions.** Can't run a native binary with minutes-long solves.
- **One container per solve via the Docker socket.** Strongest isolation, but the socket is a security hole and isn't portable across hosts.

## Consequences

- Development, the demo and any early deployment use the same Compose file.
- Every way a solve can end (normal, timeout, out of memory, quiet-period stop) keeps the best valid layout and records why the run ended.
- When a host is chosen, a new ADR records it and checks the host's limits against these needs: run time, memory, child processes, persistent volumes.
- Issue #26, step 6 (deploy and repeat the spike's call on the target host) shrinks to "runs under Compose". It is checked by the walking skeleton.
