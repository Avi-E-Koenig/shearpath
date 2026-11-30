<script setup lang="ts">
// A role's inbox: its alerts, newest first, live on `coordination` (release B).
import type { DemoRole, Inbox } from '@shearpath/contracts';
import type { z } from 'zod';
import { get } from '../api.ts';
import { useLiveResource } from '../live/use-live.ts';

const props = defineProps<{ role: DemoRole }>();

const inbox = useLiveResource(() => get<z.infer<typeof Inbox>>(`/coordination/inbox?role=${props.role}`), () => ['coordination']);

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
</script>

<template>
  <section
    aria-labelledby="inbox-heading"
    class="inbox"
  >
    <h2 id="inbox-heading">
      Inbox
    </h2>
    <p
      v-if="inbox.error.value"
      role="alert"
    >
      {{ inbox.error.value }}
    </p>
    <ul v-if="inbox.data.value?.alerts.length">
      <li
        v-for="alert in inbox.data.value.alerts"
        :key="alert.id"
        :data-kind="alert.kind"
      >
        <strong>Alert</strong> · {{ alert.message }} <small>{{ time(alert.raisedAt) }}</small>
      </li>
    </ul>
    <p v-else-if="inbox.data.value">
      Nothing for you right now.
    </p>
  </section>
</template>

<style scoped>
.inbox li[data-kind='order-revision-pending'] {
  border-left: 4px solid #c77700;
  padding-left: 8px;
  margin-bottom: 4px;
}
</style>
