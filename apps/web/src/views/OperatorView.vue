<script setup lang="ts">
// The operator (demo steps 5 and 6) picks the station they work at, which this browser remembers, and
// sees its operations and inbox. They report a released job's cut as its layout planned, then fold the
// part groups whose route folds them. Live on the job's own topic only (an operator's duty).
// Release B: their inbox, where folding acknowledges a revised work order before folding more;
// surplus parts are held, not folded.
import type { OrderLineage } from '@shearpath/contracts';
import type { z } from 'zod';
import { computed, ref } from 'vue';
import { get, post } from '../api.ts';
import { useAction } from '../action.ts';
import InboxPanel from '../components/InboxPanel.vue';
import { useLiveResource } from '../live/use-live.ts';
import { operatorStation, pickStation } from '../operator-station.ts';
import { loadJob, loadJobs, loadOrders, locationId, releasedSheets, shortId, stations, type JobT } from '../plant.ts';

type LineageT = z.infer<typeof OrderLineage>;

const jobs = useLiveResource(async () => (await loadJobs()).filter((job) => job.status === 'released'), () => ['jobs']);
const selected = ref<string>();
const action = useAction();

const stationCode = computed({ get: () => operatorStation.value?.code ?? '', set: pickStation });
const performs = (operation: 'cut' | 'fold') => operatorStation.value?.operations.includes(operation) ?? false;

/** The selected job, with each of its work orders' part groups (from the orders' lineage). */
const detail = useLiveResource(
  async () => {
    if (!selected.value) return undefined;
    const job = await loadJob(selected.value);
    const itemIds = new Set(job.workOrders.map((workOrder) => workOrder.orderItemId));
    const orders = (await loadOrders()).filter((order) => order.items.some((item) => itemIds.has(item.orderItemId)));
    const lineages = await Promise.all(
      orders.map((order) =>
        get<LineageT>(`/production/lineage?order=${encodeURIComponent(order.sourceOrderId)}&sourceSystem=${encodeURIComponent(order.sourceSystem)}`),
      ),
    );
    const groups = lineages
      .flatMap((lineage) => lineage.items.flatMap((item) => item.partGroups.map((group) => ({ ...group, sourceLineId: item.sourceLineId }))))
      .filter((group) => job.workOrders.some((workOrder) => workOrder.workOrderId === group.workOrderId));
    return { job, groups };
  },
  () => (selected.value ? [`job:${selected.value}`] : []),
);

const releasedLayout = (job: JobT) => job.candidates.find((candidate) => candidate.id === job.releasedCandidateId)?.layout;

async function reportCut() {
  const job = detail.data.value?.job;
  const sheets = job && releasedSheets(job);
  const station = operatorStation.value;
  if (!job || !sheets || !station) return;
  await action.run(() =>
    post('/production/reports', {
      operation: 'cut',
      cuttingJobId: job.id,
      stationId: station.id,
      scrapLocationId: locationId('scrap'),
      sheetsConsumed: sheets,
      parts: job.workOrders.map((workOrder) => ({ workOrderId: workOrder.workOrderId, quantity: workOrder.quantity })),
      // As planned: one scrap strip for each offcut rectangle the released layout leaves.
      scrapStrips: releasedLayout(job)?.sheets.reduce((strips, sheet) => strips + sheet.waste.length, 0) ?? 0,
    }),
  );
  await detail.reload();
}

/** A cut group whose route folds it, not folded or split yet, and not surplus. */
const toFold = (group: { partGroupId: string; workOrderId: string; state: string; surplus: boolean }) =>
  group.state === 'cut' &&
  !group.surplus &&
  (detail.data.value?.job.workOrders.find((workOrder) => workOrder.workOrderId === group.workOrderId)?.route.includes('fold') ?? false) &&
  !detail.data.value?.groups.some((other) => other.madeFrom === group.partGroupId);

/** A group a work order revision divided: its pieces belong to the groups it was split into. */
const wasSplit = (group: { partGroupId: string }) =>
  detail.data.value?.groups.some((other) => other.madeFrom === group.partGroupId && other.operation === 'split') ?? false;

async function reportFold(partGroupId: string, quantity: number) {
  const station = operatorStation.value;
  if (!station) return;
  await action.run(() =>
    post('/production/reports', {
      operation: 'fold',
      partGroupId,
      stationId: station.id,
      quantity,
    }),
  );
  await detail.reload();
}
</script>

<template>
  <section aria-label="Your station">
    <p v-if="stations.length === 0">
      This plant has no stations, so there is nothing to report at.
    </p>
    <template v-else>
      <label for="operator-station">Station</label>
      <select
        id="operator-station"
        v-model="stationCode"
      >
        <option
          value=""
          disabled
        >
          Pick a station
        </option>
        <option
          v-for="station in stations"
          :key="station.id"
          :value="station.code"
        >
          {{ station.name }}
        </option>
      </select>
    </template>
    <p v-if="stations.length > 0 && !operatorStation">
      Pick the station you're working at to see its work and inbox.
    </p>
  </section>

  <!-- Keyed by the station: another station's inbox starts empty and loads its own. -->
  <InboxPanel
    v-if="operatorStation"
    :key="operatorStation.id"
    role="operator"
    :station-id="operatorStation.id"
    @changed="detail.reload()"
  />

  <section
    v-if="operatorStation"
    aria-labelledby="work-heading"
  >
    <h2 id="work-heading">
      Released jobs
    </h2>
    <ul>
      <li
        v-for="job in jobs.data.value ?? []"
        :key="job.id"
      >
        <button @click="selected = job.id">
          Job {{ shortId(job.id) }}
        </button>
      </li>
      <li v-if="(jobs.data.value ?? []).length === 0">
        None released yet.
      </li>
    </ul>
  </section>

  <section
    v-if="operatorStation && detail.data.value"
    :aria-label="`Job ${shortId(detail.data.value.job.id)} at the machines`"
  >
    <h3>Job {{ shortId(detail.data.value.job.id) }}</h3>
    <table>
      <thead>
        <tr><th>Work order</th><th>Quantity</th><th>Route</th></tr>
      </thead>
      <tbody>
        <tr
          v-for="workOrder in detail.data.value.job.workOrders"
          :key="workOrder.workOrderId"
        >
          <td>{{ shortId(workOrder.workOrderId) }}</td>
          <td>{{ workOrder.quantity }}</td>
          <td>{{ workOrder.route.join(' → ') }}</td>
        </tr>
      </tbody>
    </table>
    <button
      v-if="performs('cut') && detail.data.value.groups.length === 0"
      :disabled="action.busy.value"
      @click="reportCut"
    >
      Report cut ({{ releasedSheets(detail.data.value.job) }} sheets)
    </button>

    <h4>Part groups</h4>
    <ul>
      <li
        v-for="group in detail.data.value.groups"
        :key="group.partGroupId"
        :data-state="group.state"
      >
        {{ group.sourceLineId }}: {{ group.pieces }} parts, {{ group.state }}<template v-if="group.surplus">
          · surplus, held for the planner
        </template><template v-else-if="wasSplit(group)">
          · split by a work order revision
        </template>
        <button
          v-if="performs('fold') && toFold(group)"
          :disabled="action.busy.value"
          @click="reportFold(group.partGroupId, group.pieces)"
        >
          Report fold
        </button>
      </li>
      <li v-if="detail.data.value.groups.length === 0">
        Not cut yet.
      </li>
    </ul>
    <p
      v-if="action.error.value"
      role="alert"
    >
      {{ action.error.value }}
    </p>
  </section>
</template>
