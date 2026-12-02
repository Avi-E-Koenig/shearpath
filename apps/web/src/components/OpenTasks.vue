<script setup lang="ts">
// Every open or claimed task, for every role (release B), with how long it has waited: so the
// supervisor sees who owns each one and whether it's stuck. Nothing escalates. Live on
// `coordination`; the waiting times tick on their own.
import type { OpenTaskList } from '@shearpath/contracts';
import type { z } from 'zod';
import { onScopeDispose, ref } from 'vue';
import { get } from '../api.ts';
import { useLiveResource } from '../live/use-live.ts';

const tasks = useLiveResource(() => get<z.infer<typeof OpenTaskList>>('/coordination/tasks'), () => ['coordination']);

const now = ref(Date.now());
const ticker = setInterval(() => (now.value = Date.now()), 1000);
onScopeDispose(() => clearInterval(ticker));

/** How long a task has waited since it was raised: "45 s", "3 min 12 s", "2 h 5 min". */
function waited(createdAt: string): string {
  const seconds = Math.max(0, Math.floor((now.value - Date.parse(createdAt)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
</script>

<template>
  <section aria-labelledby="open-tasks-heading">
    <h2 id="open-tasks-heading">
      Open tasks
    </h2>
    <p
      v-if="tasks.error.value"
      role="alert"
    >
      {{ tasks.error.value }}
    </p>
    <table v-if="tasks.data.value?.length">
      <thead>
        <tr><th>Task</th><th>For</th><th>Owner</th><th>Waiting</th></tr>
      </thead>
      <tbody>
        <tr
          v-for="task in tasks.data.value"
          :key="task.id"
          :data-kind="task.kind"
          :data-state="task.state"
        >
          <td>{{ task.title }}</td>
          <td>{{ task.role }}</td>
          <td>{{ task.claimedBy ? `${task.claimedBy.name} (claimed)` : 'unclaimed' }}</td>
          <td class="waiting">
            {{ waited(task.createdAt) }}
          </td>
        </tr>
      </tbody>
    </table>
    <p v-else-if="tasks.data.value">
      No open tasks.
    </p>
  </section>
</template>

<style scoped>
.waiting {
  font-variant-numeric: tabular-nums;
}
</style>
