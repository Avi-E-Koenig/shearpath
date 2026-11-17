# Planning

Turns accepted demand into instructions the floor can execute: what to make, in what order of operations, from which material and with which layout.

## Language

**Work order**:
A quantity of one order item planned to go through its route together; changed only by releasing a new revision.
_Avoid_: Production batch, production plan, job, batch

**Route**:
The ordered operations a work order goes through, such as cut then fold.
_Avoid_: Routing, process, workflow

**Cutting job**:
One layout cut from reserved sheets, producing parts for one or more work orders.
_Avoid_: Nest, cutting plan, shared run

**Layout**:
The arrangement of parts on a sheet, proposed by the solver and released by the planner.
_Avoid_: Nest, cutting pattern, plan

**Solve job**:
One request for a live solve of a cutting job, queued until a solver worker claims it. Each claim is an attempt, held under a lease that the worker renews while it solves; only the current attempt may save the result.
_Avoid_: Solver run, optimisation, nest job

**Planner**:
The role that releases work orders, cutting jobs and layouts, and reserves stock for them.
_Avoid_: Scheduler, production planner

**Operation**:
One step of a route, performed at a station, such as cutting or folding.
_Avoid_: Process step, stage, task

**Cutting profile**:
A versioned set of machine constraints a layout must respect, such as cut width, edge trim and allowed rotations.
_Avoid_: Machine settings, cut settings
