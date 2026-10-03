---
status: proposed
---
# The solver runs in on-demand containers on a self-hosted Linux VM

For now, Shearpath is hosted on a Linux VM that we run ourselves, with Docker. Each solve request starts a PackingSolver container with its own memory and CPU limits and stops it when the solve ends. We chose this over managed platforms because the solver is a native binary run as a separate process ([ADR 0005](0005-solver-behind-validated-adapter.md)), solves can take minutes, and a VM gives us containers, child processes and long-running jobs without platform limits while the project is young.

The [packaging spike](../../spikes/solver-packaging/README.md) verified the container: 129 MB image, standard C/C++ libraries only, and valid layouts on public benchmarks and real jobs. The deployment check on the VM (issue #26, step 6) is on hold, so this record stays proposed until a VM runs the spike's script.

## Considered options

- **Serverless functions.** No container support for a native binary, and execution time limits shorter than a large solve.
- **A managed container host (Fly.io, Railway, Render).** Workable and still possible later, but adds per-platform limits on run time, memory and child processes that a VM avoids.
- **One long-running solver service.** Fewer container starts, but one bad solve's memory growth or a crash affects every request; per-request containers isolate them.

## Consequences

- Each solve gets its own container. The defaults are 1 GiB memory and 1 CPU, or 2 GiB for unlimited stages and long background runs. Requests may override them. Peak memory grows with search time; the highest measured with the quiet-period stop was 358 MiB.
- The host runs no more solves at once than it has physical cores, and queues the rest. Above that, each solve slows by about 2×, and tight limits start failing.
- The app must clean up after every exit path: timeout, out-of-memory kill and early stop. Each one keeps the best valid layout found and records why the run ended.
- We own the VM: patches, backups and monitoring. Moving to a managed host later means re-checking its limits against these needs.
- Whether the app and PostgreSQL share the VM is open until the deployment check.
