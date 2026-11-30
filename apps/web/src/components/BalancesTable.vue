<script setup lang="ts">
// Stock on hand by item and location, live on `stock`.
import type { Balance } from '@shearpath/contracts';
import type { z } from 'zod';
import { get } from '../api.ts';
import { useLiveResource } from '../live/use-live.ts';
import { loadLots, locationCode, shortId } from '../plant.ts';

type BalanceT = z.infer<typeof Balance>;

const balances = useLiveResource(async () => {
  const [rows, lots] = await Promise.all([get<BalanceT[]>('/ledger/balances'), loadLots()]);
  const lotOf = new Map(lots.map((lot) => [lot.stockItemId, lot]));
  return rows.map((row) => {
    const lot = lotOf.get(row.itemId);
    return { ...row, item: lot ? `${lot.material} ${lot.thicknessMm} mm ${lot.widthMm}×${lot.lengthMm}` : `parts ${shortId(row.itemId)}` };
  });
}, () => ['stock']);
</script>

<template>
  <section aria-labelledby="balances-heading">
    <h2 id="balances-heading">
      Balances
    </h2>
    <p
      v-if="balances.error.value"
      role="alert"
    >
      {{ balances.error.value }}
    </p>
    <table>
      <thead>
        <tr><th>Item</th><th>Location</th><th>Quantity</th></tr>
      </thead>
      <tbody>
        <tr
          v-for="row in balances.data.value ?? []"
          :key="row.itemId + row.locationId"
          :data-location="locationCode(row.locationId)"
        >
          <td>{{ row.item }}</td>
          <td>{{ locationCode(row.locationId) }}</td>
          <td>{{ row.quantity }} {{ row.unit }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
