# Production

Cut parts and what actually happened at stations. Production owns the parts a run creates, their state and where they came from; their location and quantity are tracked in the shared Stock Ledger.

## Language

**Run**:
One actual execution of work at a station, such as cutting a cutting job or folding a work order's parts, recorded by a production report.
_Avoid_: Production run, job, execution

**Part**:
One produced piece of an order item.
_Avoid_: Unit, piece, item

**Part group**:
Parts of the same order item, in the same state and from the same run, moved and counted together under one identity; individual members are not identified.
_Avoid_: Handling unit, handling group, counted group, batch, stack

**Tracked part**:
A part with its own identity, followed individually through every step.
_Avoid_: Physical unit, serialized part, labeled unit

**Operator**:
The role that records runs at a station and raises help requests from it.
_Avoid_: Processor, report-processing operator, worker

**Correction**:
A new record that fixes an earlier wrong one, linked to it and stating old and new values; the original stays visible.
_Avoid_: Edit, amendment, reversal, fix

**Station**:
A machine or work area with one input location, one output location and the operations it performs, such as cutting or folding; a location belongs to at most one station.
_Avoid_: Machine, work center, cell

**Production report**:
The operator's record of a run: what was consumed and what was produced.
_Avoid_: Output report, run report, log

**Scrap**:
Material from a run that can't be reused, counted in its own unit and never added to parts or sheets.
_Avoid_: Waste, offcut, reject

**Shortfall**:
Fewer good parts from a run than the work order planned.
_Avoid_: Underrun, shortage, deficit

**Surplus**:
More good parts from a run than the work order planned, held until the planner decides what happens to them.
_Avoid_: Overrun, extra, excess
