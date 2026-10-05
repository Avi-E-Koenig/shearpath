# Inventory

Raw material: what the warehouse holds, where it is, and what is already claimed. Inventory is the single source of truth for how much raw material is free. Cut parts belong to Production; both are tracked in the shared Stock Ledger.

## Language

**Raw material**:
Stock received from outside the plant, such as sheets, and remnants returned to storage; everything a cutting job can consume.
_Avoid_: Materials, supplies

**Reservation**:
A claim on a quantity of raw material for a cutting job, which makes that quantity unavailable to anything else without moving it.
_Avoid_: Allocation, booking, hold, release

**Issue**:
Fulfilling a reservation by dispatching the reserved raw material to the station that will consume it; the reservation is then issued and the stock stays unavailable.
_Avoid_: Allocation, release, pick

**Cancellation**:
Ending an unissued reservation so its quantity becomes free again; the reservation stays on record as cancelled.
_Avoid_: Release, unreserve, deallocation

**Free quantity**:
Usable stock at a location minus everything held or reserved.
_Avoid_: Available stock, stock level

**Intake**:
Raw material entering the plant from outside, recorded as a new lot at a warehouse location.
_Avoid_: Receipt, receiving, goods-in

**Intake clerk**:
The role that records intake.
_Avoid_: Receiver, receive-inventory role

**Lot**:
Interchangeable raw material received together, sharing one specification; its sheet count is authoritative.
_Avoid_: Batch, stock item, material

**Remnant**:
A reusable leftover from a run, with measured dimensions; Production output until placed in remnant storage, raw material after.
_Avoid_: Offcut, leftover, drop
