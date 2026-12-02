<script setup lang="ts">
// An order's timeline (release B): every step recorded about it, read from its events, each with
// what happened, which role did it and when. Live on the topics its steps arrive on.
import type { OrderTimeline } from '@shearpath/contracts';
import type { z } from 'zod';
import { watch } from 'vue';
import { get } from '../api.ts';
import { useLiveResource } from '../live/use-live.ts';

const props = defineProps<{ orderId: string }>();

const timeline = useLiveResource(
  () => get<z.infer<typeof OrderTimeline>>(`/ordering/orders/${props.orderId}/timeline`),
  () => ['orders', 'coordination', 'stock'],
);
watch(
  () => props.orderId,
  () => void timeline.reload(),
);

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
</script>

<template>
  <p
    v-if="timeline.error.value"
    role="alert"
  >
    {{ timeline.error.value }}
  </p>
  <ol
    v-if="timeline.data.value"
    class="timeline"
    aria-label="Order timeline"
  >
    <li
      v-for="entry in timeline.data.value.entries"
      :key="entry.id"
      :data-type="entry.type"
      :data-role="entry.role"
    >
      <small>{{ time(entry.occurredAt) }}</small>
      <span class="role">{{ entry.role }}</span>
      {{ entry.summary }}
    </li>
  </ol>
</template>

<style scoped>
.timeline {
  padding-left: 0;
  list-style: none;
}
.timeline li {
  padding: 2px 0 2px 8px;
  border-left: 2px solid #9e9e9e;
}
.timeline small {
  font-variant-numeric: tabular-nums;
  margin-right: 6px;
}
.timeline .role {
  display: inline-block;
  min-width: 6em;
  font-weight: 600;
}
</style>
