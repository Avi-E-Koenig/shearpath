---
status: accepted
---
# The layout solver runs behind an adapter, and its output is validated independently

Cutting layouts come from PackingSolver, an open-source C++ solver, run as a separate process with a time limit behind a versioned adapter. Its output is never trusted directly: an independent check confirms every part fits the sheet, nothing overlaps, every cut is a straight guillotine cut, and every ordered part is present, before a planner may release the layout. We chose this over linking the solver as a library and trusting its answer because a native crash or timeout must not take down the app, and a released layout drives real cutting.

## Considered options

- **Link the solver as a library in the API process.** Faster calls, but a native crash or runaway search takes the service with it.
- **Write our own solver.** Full control, but months of work on a solved problem.

## Consequences

- The solver only proposes geometry; it never reserves or moves stock, and a failure leaves everything unchanged.
- Whether release A runs the solver live or shows a precomputed, validated layout through the same adapter is still open, pending a packaging test on the chosen host.
