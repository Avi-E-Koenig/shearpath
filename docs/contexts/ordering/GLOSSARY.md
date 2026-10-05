# Ordering

Orders arriving from the upstream system: importing, validating and approving them before any planning starts.

## Language

**Order**:
A customer's request received from the upstream system, made of one or more order items.
_Avoid_: Production order, sales order, job

**Order item**:
One line of an order: what to make and how many, owned by that order alone even when another order asks for identical parts.
_Avoid_: Order line, order item definition, SKU, product

**Order revision**:
A new version of an order received from upstream, which the order approver accepts or rejects; every version is kept.
_Avoid_: Order update, amendment, change order

**Import**:
One delivery of orders from the upstream system, by file or API.
_Avoid_: Import batch, upload, sync

**Order approver**:
The role that accepts or rejects imported orders before they can be planned.
_Avoid_: Order reviewer, approve-order role
