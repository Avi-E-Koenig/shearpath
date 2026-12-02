<script setup lang="ts">
// The warehouse (demo steps 1, 4 and 6's moves): takes sheets in, issues a released job's reserved
// sheets to the guillotine, and moves stock between locations with two-sided transfers (ADR 0003).
import type { Reservation, Transfer } from '@shearpath/contracts';
import type { z } from 'zod';
import { computed, reactive } from 'vue';
import { get, post } from '../api.ts';
import { useAction } from '../action.ts';
import BalancesTable from '../components/BalancesTable.vue';
import { useLiveResource } from '../live/use-live.ts';
import { loadJob, loadJobs, loadLots, locationCode, locationId, locations, releasedSheets, shortId } from '../plant.ts';

type TransferT = z.infer<typeof Transfer>;
type ReservationT = z.infer<typeof Reservation>;

const lots = useLiveResource(loadLots, () => ['stock']);
const transfers = useLiveResource(() => get<TransferT[]>('/ledger/transfers'), () => ['stock']);
// Reservations and issues arrive as StockReserved and StockIssued on `stock`, and releases on
// `jobs`: the released jobs, with each one's reservation as Inventory has it, reload with them.
const released = useLiveResource(async () => {
  const summaries = (await loadJobs()).filter((job) => job.status === 'released');
  return Promise.all(
    summaries.map(async (summary) => {
      const job = await loadJob(summary.id);
      const reservation =
        job.reservation.status === 'reserved' ? await get<ReservationT>(`/inventory/reservations/${job.reservation.reservationId}`) : undefined;
      return { ...job, issue: reservation?.state };
    }),
  );
}, () => ['stock', 'jobs']);
const balances = useLiveResource(() => get<{ itemId: string; locationId: string; quantity: number }[]>('/ledger/balances'), () => ['stock']);
const action = useAction();

const warehouses = computed(() => locations.value.filter((location) => location.type === 'warehouse'));
const intake = reactive({ locationId: '', sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });

async function recordIntake() {
  const at = intake.locationId || warehouses.value[0]?.id;
  await action.run(() => post('/inventory/lots', { ...intake, locationId: at }));
  await lots.reload();
}

/** Demo step 4: a transfer from the lot's rack to the guillotine, then the reservation issued on it. */
async function issue(job: NonNullable<typeof released.data.value>[number]) {
  if (job.reservation.status !== 'reserved' || job.issue !== 'active') return;
  const reservationId = job.reservation.reservationId;
  const lot = lots.data.value?.find((found) => found.id === job.lotId);
  const sheets = releasedSheets(job);
  if (!lot || !sheets) return;
  await action.run(async () => {
    const { transferId } = await post<{ transferId: string }>('/ledger/transfers', {
      itemId: lot.stockItemId,
      fromLocationId: lot.locationId,
      toLocationId: locationId('guillotine-in'),
      quantity: sheets,
    });
    await post(`/inventory/reservations/${reservationId}/issue`, { transferId });
  });
  await Promise.all([transfers.reload(), released.reload()]);
}

const move = reactive({ itemId: '', fromLocationId: '', toLocationId: '', quantity: 1 });
const movable = computed(() => {
  const lotOf = new Map((lots.data.value ?? []).map((lot) => [lot.stockItemId, lot]));
  return (balances.data.value ?? [])
    .filter((balance) => balance.quantity > 0)
    .map((balance) => {
      const lot = lotOf.get(balance.itemId);
      return { ...balance, item: lot ? `${lot.material} ${lot.thicknessMm} mm sheets` : `parts ${shortId(balance.itemId)}` };
    });
});

function pickBalance(key: string) {
  const [itemId, fromLocationId] = key.split('@');
  const balance = movable.value.find((found) => found.itemId === itemId && found.locationId === fromLocationId);
  Object.assign(move, { itemId, fromLocationId, quantity: balance?.quantity ?? 1 });
}

async function requestMove() {
  const requested = await action.run(() => post<{ transferId: string }>('/ledger/transfers', move));
  if (requested) await action.run(() => post(`/ledger/transfers/${requested.transferId}/dispatch`));
  await transfers.reload();
}

async function dispatch(transfer: TransferT) {
  await action.run(() => post(`/ledger/transfers/${transfer.id}/dispatch`));
  await transfers.reload();
}

async function receive(transfer: TransferT) {
  await action.run(() => post(`/ledger/transfers/${transfer.id}/receive`, { quantity: transfer.quantity - transfer.receivedQuantity }));
  await transfers.reload();
}
</script>

<template>
  <section aria-labelledby="intake-heading">
    <h2 id="intake-heading">
      Intake
    </h2>
    <label>
      At
      <select v-model="intake.locationId">
        <option
          v-for="location in warehouses"
          :key="location.id"
          :value="location.id"
        >
          {{ location.code }}
        </option>
      </select>
    </label>
    <label>Sheets <input
      v-model.number="intake.sheets"
      type="number"
      min="1"
    ></label>
    <label>Material <input v-model="intake.material"></label>
    <label>Thickness (mm) <input
      v-model.number="intake.thicknessMm"
      type="number"
    ></label>
    <label>Width (mm) <input
      v-model.number="intake.widthMm"
      type="number"
    ></label>
    <label>Length (mm) <input
      v-model.number="intake.lengthMm"
      type="number"
    ></label>
    <button
      :disabled="action.busy.value"
      @click="recordIntake"
    >
      Record intake
    </button>
    <p
      v-if="action.error.value"
      role="alert"
    >
      {{ action.error.value }}
    </p>
  </section>

  <section aria-labelledby="lots-heading">
    <h2 id="lots-heading">
      Lots
    </h2>
    <table>
      <thead>
        <tr><th>Lot</th><th>Sheet</th><th>At</th><th>On hand</th><th>Reserved</th><th>Free</th></tr>
      </thead>
      <tbody>
        <tr
          v-for="lot in lots.data.value ?? []"
          :key="lot.id"
        >
          <td>{{ shortId(lot.id) }}</td>
          <td>{{ lot.material }} {{ lot.thicknessMm }} mm {{ lot.widthMm }}×{{ lot.lengthMm }}</td>
          <td>{{ locationCode(lot.locationId) }}</td>
          <td>{{ lot.onHand }}</td>
          <td>{{ lot.reserved }}</td>
          <td>{{ lot.free }}</td>
        </tr>
      </tbody>
    </table>
  </section>

  <section aria-labelledby="issue-heading">
    <h2 id="issue-heading">
      Released jobs
    </h2>
    <ul>
      <li
        v-for="job in released.data.value ?? []"
        :key="job.id"
      >
        Job {{ shortId(job.id) }}: {{ releasedSheets(job) }} sheets, reservation {{ job.issue ?? job.reservation.status }}
        <button
          v-if="job.issue === 'active'"
          :disabled="action.busy.value"
          @click="issue(job)"
        >
          Issue to guillotine
        </button>
      </li>
      <li v-if="(released.data.value ?? []).length === 0">
        None.
      </li>
    </ul>
  </section>

  <section aria-labelledby="transfers-heading">
    <h2 id="transfers-heading">
      Transfers
    </h2>
    <fieldset>
      <legend>Move stock</legend>
      <label>
        Stock
        <select
          aria-label="Stock to move"
          @change="pickBalance(($event.target as HTMLSelectElement).value)"
        >
          <option value="">choose</option>
          <option
            v-for="balance in movable"
            :key="balance.itemId + balance.locationId"
            :value="`${balance.itemId}@${balance.locationId}`"
          >
            {{ balance.item }} at {{ locationCode(balance.locationId) }} ({{ balance.quantity }})
          </option>
        </select>
      </label>
      <label>
        To
        <select
          v-model="move.toLocationId"
          aria-label="Destination"
        >
          <option
            v-for="location in locations.filter((l) => l.type !== 'in_transit')"
            :key="location.id"
            :value="location.id"
          >
            {{ location.code }}
          </option>
        </select>
      </label>
      <label>Quantity <input
        v-model.number="move.quantity"
        type="number"
        min="1"
      ></label>
      <button
        :disabled="action.busy.value || !move.itemId || !move.toLocationId"
        @click="requestMove"
      >
        Dispatch
      </button>
    </fieldset>
    <table>
      <thead>
        <tr><th>From</th><th>To</th><th>Quantity</th><th>State</th><th /></tr>
      </thead>
      <tbody>
        <tr
          v-for="transfer in transfers.data.value ?? []"
          :key="transfer.id"
        >
          <td>{{ locationCode(transfer.fromLocationId) }}</td>
          <td>{{ locationCode(transfer.toLocationId) }}</td>
          <td>{{ transfer.receivedQuantity }} / {{ transfer.quantity }}</td>
          <td>{{ transfer.state }}</td>
          <td>
            <button
              v-if="transfer.state === 'requested'"
              :disabled="action.busy.value"
              @click="dispatch(transfer)"
            >
              Dispatch
            </button>
            <button
              v-if="transfer.state === 'in_transit' || transfer.state === 'partially_arrived'"
              :disabled="action.busy.value"
              @click="receive(transfer)"
            >
              Receive
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>

  <BalancesTable />
</template>
