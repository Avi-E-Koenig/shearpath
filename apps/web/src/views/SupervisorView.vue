<script setup lang="ts">
// The supervisor (demo step 7): watches orders, open tasks and stock live, and traces an order from
// its parts, wherever they are now, back to the sheets they came from, with its timeline.
import type { OrderLineage } from '@shearpath/contracts';
import type { z } from 'zod';
import { ref } from 'vue';
import { get } from '../api.ts';
import { useAction } from '../action.ts';
import BalancesTable from '../components/BalancesTable.vue';
import OpenTasks from '../components/OpenTasks.vue';
import OrderTimeline from '../components/OrderTimeline.vue';
import { useLiveResource } from '../live/use-live.ts';
import { loadOrders, shortId } from '../plant.ts';

type LineageT = z.infer<typeof OrderLineage>;

const orders = useLiveResource(loadOrders, () => ['orders']);
const lineage = ref<LineageT>();
const action = useAction();

async function trace(sourceOrderId: string, sourceSystem: string) {
  lineage.value = await action.run(() =>
    get<LineageT>(`/production/lineage?order=${encodeURIComponent(sourceOrderId)}&sourceSystem=${encodeURIComponent(sourceSystem)}`),
  );
}

/** Surplus parts (Output Variance): awaiting the planner, or kept as general stock, out of the order's demand. */
const surplusNote = (group: { surplus: boolean; disposition?: string }) =>
  group.disposition === 'general_stock' ? ', surplus kept as general stock' : group.surplus ? ', surplus awaiting the planner' : '';
</script>

<template>
  <section aria-labelledby="overview-heading">
    <h2 id="overview-heading">
      Orders
    </h2>
    <table>
      <thead>
        <tr><th>Order</th><th>Customer</th><th>Status</th><th /></tr>
      </thead>
      <tbody>
        <tr
          v-for="order in orders.data.value ?? []"
          :key="order.id"
          :data-order="order.sourceOrderId"
        >
          <td>{{ order.sourceOrderId }}</td>
          <td>{{ order.customer }}</td>
          <td>{{ order.status }}</td>
          <td>
            <button
              v-if="order.status === 'accepted'"
              @click="trace(order.sourceOrderId, order.sourceSystem)"
            >
              Trace
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>

  <OpenTasks />

  <section
    v-if="lineage"
    aria-labelledby="lineage-heading"
  >
    <h2 id="lineage-heading">
      Lineage of {{ lineage.order.sourceOrderId }}
    </h2>
    <div
      v-for="item in lineage.items"
      :key="item.orderItemId"
    >
      <h3>Line {{ item.sourceLineId }} ({{ item.quantity }} ordered)</h3>
      <ul>
        <li
          v-for="group in item.partGroups"
          :key="group.partGroupId"
        >
          {{ group.pieces }} parts {{ group.state }}{{ surplusNote(group) }},
          {{ group.locations.length ? `at ${group.locations.map((l) => `${l.code} (${l.quantity})`).join(', ')}` : 'used up by the next operation' }}
        </li>
        <li
          v-for="cut in item.cuts"
          :key="cut.runId"
        >
          cut from {{ cut.sheetsConsumed }} sheets of lot {{ shortId(cut.lot.lotId) }} ({{ cut.lot.material }} {{ cut.lot.thicknessMm }} mm)
        </li>
        <li v-if="item.partGroups.length === 0">
          Nothing made yet.
        </li>
      </ul>
    </div>
    <h3>Timeline</h3>
    <OrderTimeline :order-id="lineage.order.orderId" />
  </section>
  <p
    v-if="action.error.value"
    role="alert"
  >
    {{ action.error.value }}
  </p>

  <BalancesTable />
</template>
