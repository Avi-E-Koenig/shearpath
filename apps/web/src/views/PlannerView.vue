<script setup lang="ts">
// The planner (demo steps 2 and 3): imports and decides orders, then plans a cutting job for the
// accepted items from one lot, solves it again if they like, and releases a candidate.
import { computed, reactive, ref } from 'vue';
import { get, post } from '../api.ts';
import { useAction } from '../action.ts';
import JobDetail from '../components/JobDetail.vue';
import { useLiveResource } from '../live/use-live.ts';
import { loadJobs, loadLots, loadOrders, shortId } from '../plant.ts';

const orders = useLiveResource(loadOrders, () => ['orders']);
const lots = useLiveResource(loadLots, () => ['stock']);
const profiles = useLiveResource(() => get<{ id: string; name: string; revision: number }[]>('/planning/cutting-profiles'), () => []);
const selected = ref<string>();
const jobs = useLiveResource(loadJobs, () => (selected.value ? [`job:${selected.value}`] : []));
const action = useAction();

/** The two-order scenario's orders, with fresh upstream ids so the demo can run again. */
async function importDemoOrders() {
  const run = Date.now().toString(36).toUpperCase();
  const order = (name: string, width: number, quantity: number) => ({
    sourceOrderId: `${name}-${run}`,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
  });
  await action.run(() => post('/ordering/imports', { sourceSystem: 'fictional-erp', orders: [order('O-101', 500, 8), order('O-102', 300, 6)] }));
  await orders.reload();
}

async function decide(orderId: string, decision: 'approve' | 'reject') {
  await action.run(() => post(`/ordering/orders/${orderId}/${decision}`));
  await orders.reload();
}

const accepted = computed(() =>
  (orders.data.value ?? [])
    .filter((order) => order.status === 'accepted')
    .flatMap((order) => order.items.map((item) => ({ ...item, label: `${order.sourceOrderId} · ${item.widthMm}×${item.lengthMm} × ${item.quantity}` }))),
);

const draft = reactive({ lotId: '', profileId: '', routes: {} as Record<string, '' | 'cut' | 'cut-fold'> });

async function createJob() {
  const items = Object.entries(draft.routes)
    .filter(([, route]) => route)
    .map(([orderItemId, route]) => ({ orderItemId, route }));
  const created = await action.run(() =>
    post<{ cuttingJobId: string }>('/planning/cutting-jobs', { cuttingProfileRevisionId: draft.profileId, lotId: draft.lotId, items }),
  );
  if (created) {
    selected.value = created.cuttingJobId;
    draft.routes = {};
  }
  await jobs.reload();
}
</script>

<template>
  <section aria-labelledby="orders-heading">
    <h2 id="orders-heading">
      Orders
    </h2>
    <button
      :disabled="action.busy.value"
      @click="importDemoOrders"
    >
      Import demo orders
    </button>
    <table>
      <thead>
        <tr><th>Order</th><th>Customer</th><th>Items</th><th>Status</th><th /></tr>
      </thead>
      <tbody>
        <tr
          v-for="order in orders.data.value ?? []"
          :key="order.id"
          :data-order="order.sourceOrderId"
        >
          <td>{{ order.sourceOrderId }}</td>
          <td>{{ order.customer }}</td>
          <td>{{ order.items.map((item) => `${item.widthMm}×${item.lengthMm} × ${item.quantity}`).join(', ') }}</td>
          <td>{{ order.status }}</td>
          <td>
            <template v-if="order.status === 'pending_approval'">
              <button
                :disabled="action.busy.value"
                @click="decide(order.id, 'approve')"
              >
                Approve
              </button>
              <button
                :disabled="action.busy.value"
                @click="decide(order.id, 'reject')"
              >
                Reject
              </button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </section>

  <section aria-labelledby="plan-heading">
    <h2 id="plan-heading">
      Plan a cutting job
    </h2>
    <label>
      Lot
      <select v-model="draft.lotId">
        <option
          v-for="lot in lots.data.value ?? []"
          :key="lot.id"
          :value="lot.id"
        >
          {{ lot.material }} {{ lot.thicknessMm }} mm {{ lot.widthMm }}×{{ lot.lengthMm }} ({{ lot.free }} free)
        </option>
      </select>
    </label>
    <label>
      Cutting profile
      <select v-model="draft.profileId">
        <option
          v-for="profile in profiles.data.value ?? []"
          :key="profile.id"
          :value="profile.id"
        >
          {{ profile.name }} r{{ profile.revision }}
        </option>
      </select>
    </label>
    <fieldset>
      <legend>Accepted items and their routes</legend>
      <label
        v-for="item in accepted"
        :key="item.orderItemId"
      >
        {{ item.label }}
        <select v-model="draft.routes[item.orderItemId]">
          <option value="">not in this job</option>
          <option value="cut">cut</option>
          <option value="cut-fold">cut, then fold</option>
        </select>
      </label>
      <p v-if="accepted.length === 0">
        No accepted orders yet.
      </p>
    </fieldset>
    <button
      :disabled="action.busy.value || !draft.lotId || !draft.profileId"
      @click="createJob"
    >
      Create cutting job
    </button>
    <p
      v-if="action.error.value"
      role="alert"
    >
      {{ action.error.value }}
    </p>
  </section>

  <section aria-labelledby="jobs-heading">
    <h2 id="jobs-heading">
      Cutting jobs
    </h2>
    <ul>
      <li
        v-for="job in jobs.data.value ?? []"
        :key="job.id"
      >
        <button @click="selected = job.id">
          Job {{ shortId(job.id) }} — {{ job.status }}
        </button>
      </li>
    </ul>
    <JobDetail
      v-if="selected"
      :key="selected"
      :job-id="selected"
      @changed="jobs.reload()"
    />
  </section>
</template>
