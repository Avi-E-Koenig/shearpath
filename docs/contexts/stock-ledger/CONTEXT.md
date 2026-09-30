# Stock Ledger (shared kernel)

The shared record of where physical stock is, how much, and how it moved. Used by Inventory and Production; it holds stock mechanics only, never either context's business rules.

## Language

**Stock ledger**:
The append-only record of signed stock movements from which every balance is derived.
_Avoid_: Stock table, inventory count

**Transfer**:
One physical move of stock between two locations, confirmed separately by the sending and the receiving side.
_Avoid_: Movement, issue, shipment

**Dispatch**:
The sending side's confirmation that stock has left; from then until receipt the stock is in transit.
_Avoid_: Issue, pickup, send

**Receipt**:
The receiving side's confirmation that a transfer has arrived.
_Avoid_: Intake, arrival, goods-in

**Dispatcher**:
The role that confirms dispatch.
_Avoid_: Issuer, sender

**Receiver**:
The role that confirms receipt.
_Avoid_: Intake clerk, placer

**Location**:
A named place that holds stock, of a defined type: warehouse, station input, station output, in transit, remnant storage, scrap or finished goods.
_Avoid_: Bin, area, place

**In transit**:
The state of stock that has been dispatched but not yet received; it belongs to neither end and can't be used.
_Avoid_: Pending, on the way, moving
