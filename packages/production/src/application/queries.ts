import { getLot } from '@shearpath/inventory';
import { findOrders } from '@shearpath/ordering';
import { DomainRefusal, type WorkspaceTx } from '@shearpath/platform';
import { balances, listLocations } from '@shearpath/stock-ledger';
import { selectCutSources, selectGroupsOfItems } from '../infrastructure/production-sql.ts';

// Production's queries: read-only, over Production's rows and the published APIs of Ordering,
// Inventory and the Stock Ledger.

export interface OrderLineage {
  readonly order: { orderId: string; sourceSystem: string; sourceOrderId: string; customer: string; status: string };
  readonly items: {
    orderItemId: string;
    sourceLineId: string;
    quantity: number;
    /** Every part group made for the item, each with where its pieces are now and the group it was made from. */
    partGroups: {
      partGroupId: string;
      workOrderId: string;
      state: 'cut' | 'folded';
      pieces: number;
      /** Held for the planner's decision, beyond what its work order now needs (Output Variance). */
      surplus: boolean;
      /** The planner's decision on surplus, once made: kept as general stock, out of the order's demand. */
      disposition?: 'general_stock';
      runId: string;
      operation: 'cut' | 'fold' | 'split';
      reportedAt: string;
      madeFrom?: string;
      locations: { locationId: string; code: string; quantity: number }[];
    }[];
    /** The cuts the item's parts came from: the raw lot, the job and layout, and the run's sheets (shared by every order cut in it). */
    cuts: {
      runId: string;
      cuttingJobId: string;
      layoutCandidateId: string;
      sheetsConsumed: number;
      lot: { lotId: string; material: string; thicknessMm: number; widthMm: number; lengthMm: number };
    }[];
  }[];
}

const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};

/**
 * Demo step 7: an order traced from its parts back to the sheets they came from (Lineage). For each
 * order item, every part group with where its pieces are now and what it was made from, and the
 * cuts that started them: lot, cutting job, layout and sheets consumed.
 */
export async function orderLineage(tx: WorkspaceTx, filter: { sourceOrderId: string; sourceSystem?: string }): Promise<OrderLineage> {
  const orders = await findOrders(tx, filter);
  if (orders.length === 0) refuse(404, 'order-not-found', `no order ${filter.sourceOrderId}`);
  if (orders.length > 1) {
    const systems = orders.map((order) => `${order.sourceSystem} revision ${order.sourceRevision}`).join(', ');
    refuse(409, 'order-ambiguous', `${orders.length} orders are called ${filter.sourceOrderId} (${systems}); name the source system`);
  }
  const order = orders[0]!;
  const groups = await selectGroupsOfItems(tx, order.items.map((item) => item.orderItemId));
  const sources = await selectCutSources(tx, groups.map((group) => group.partGroupId));
  const codes = new Map((await listLocations(tx)).map((location) => [location.id, location.code]));
  const lots = new Map<string, NonNullable<Awaited<ReturnType<typeof getLot>>>>();
  for (const lotId of new Set(sources.map((source) => source.lotId))) {
    const lot = await getLot(tx, lotId);
    if (!lot) throw new Error(`lineage names lot ${lotId}, which Inventory doesn't have`); // a broken invariant, not a refusal
    lots.set(lotId, lot);
  }

  const items = [];
  for (const item of order.items) {
    const own = groups.filter((group) => group.orderItemId === item.orderItemId);
    const partGroups = [];
    for (const group of own) {
      const held = await balances(tx, { itemId: group.stockItemId });
      partGroups.push({
        partGroupId: group.partGroupId,
        workOrderId: group.workOrderId,
        state: group.state,
        pieces: group.pieces,
        surplus: group.surplus,
        ...(group.disposition && { disposition: group.disposition }),
        runId: group.runId,
        operation: group.operation,
        reportedAt: group.reportedAt,
        madeFrom: group.madeFrom,
        locations: held.map((b) => ({ locationId: b.locationId, code: codes.get(b.locationId)!, quantity: b.quantity })),
      });
    }
    const cuts = new Map<string, OrderLineage['items'][number]['cuts'][number]>();
    for (const source of sources.filter((found) => own.some((group) => group.partGroupId === found.partGroupId))) {
      const lot = lots.get(source.lotId)!;
      cuts.set(source.runId, {
        runId: source.runId,
        cuttingJobId: source.cuttingJobId,
        layoutCandidateId: source.layoutCandidateId,
        sheetsConsumed: source.sheetsConsumed,
        lot: { lotId: lot.id, material: lot.material, thicknessMm: lot.thicknessMm, widthMm: lot.widthMm, lengthMm: lot.lengthMm },
      });
    }
    items.push({ orderItemId: item.orderItemId, sourceLineId: item.sourceLineId, quantity: item.quantity, partGroups, cuts: [...cuts.values()] });
  }
  const { id: orderId, sourceSystem, sourceOrderId, customer, status } = order;
  return { order: { orderId, sourceSystem, sourceOrderId, customer, status }, items };
}
