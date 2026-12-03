<script setup lang="ts">
// A role's inbox (release B), live on `coordination`: its tasks still open or claimed, oldest
// first, each claimed by the role's person before anyone acts (changed instructions are
// acknowledged in one action instead); and its alerts, newest first. A claimed revision exception
// shows the work order revision it proposes; a claimed surplus task, the planner's decision. A
// revision exception also opens its order's timeline, to see what happened before claiming it. With
// a station, only that station's entries and those that name none.
import type { DemoRole, Inbox } from '@shearpath/contracts';
import type { z } from 'zod';
import { get, post } from '../api.ts';
import { useAction } from '../action.ts';
import { useLiveResource } from '../live/use-live.ts';
import OrderTimeline from './OrderTimeline.vue';
import WorkOrderRevisionPanel from './WorkOrderRevisionPanel.vue';

const props = defineProps<{ role: DemoRole; stationId?: string }>();
const emit = defineEmits<{ changed: [] }>();

const inbox = useLiveResource(
  () => get<z.infer<typeof Inbox>>(`/coordination/inbox?role=${props.role}${props.stationId ? `&stationId=${props.stationId}` : ''}`),
  () => ['coordination'],
);
const action = useAction();

async function act(taskId: string, verb: 'claim' | 'acknowledge') {
  await action.run(() => post(`/coordination/tasks/${taskId}/${verb}`, { role: props.role }));
  await inbox.reload();
  emit('changed');
}

/** The planner keeps a surplus group as general stock (release B's one disposition). */
async function keepAsGeneralStock(partGroupId: string) {
  await action.run(() => post(`/production/surplus-groups/${partGroupId}/decision`, { disposition: 'general_stock' }));
  await inbox.reload();
  emit('changed');
}

/** The order items a revision exception changed (its details, as Ordering recorded them). */
const changedItems = (details: unknown) =>
  ((details as { items?: { orderItemId: string }[] }).items ?? []).map((item) => item.orderItemId);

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
      v-if="inbox.error.value || action.error.value"
      role="alert"
    >
      {{ inbox.error.value ?? action.error.value }}
    </p>
    <ul v-if="inbox.data.value?.tasks.length || inbox.data.value?.alerts.length">
      <li
        v-for="task in inbox.data.value?.tasks ?? []"
        :key="task.id"
        class="task"
        :data-kind="task.kind"
        :data-state="task.state"
      >
        <strong>Task</strong> · {{ task.title }} <small>{{ time(task.createdAt) }}</small>
        <template v-if="task.claimedBy">
          · <em>claimed by {{ task.claimedBy.name }} ({{ task.claimedBy.role }})</em>
        </template>
        <button
          v-else-if="task.kind === 'revision-acknowledgment'"
          :disabled="action.busy.value"
          @click="act(task.id, 'acknowledge')"
        >
          Acknowledge
        </button>
        <button
          v-else
          :disabled="action.busy.value"
          @click="act(task.id, 'claim')"
        >
          Claim
        </button>
        <button
          v-if="task.kind === 'surplus-decision' && task.state === 'claimed'"
          :disabled="action.busy.value"
          @click="keepAsGeneralStock(task.subject.id)"
        >
          Keep as general stock
        </button>
        <WorkOrderRevisionPanel
          v-if="task.kind === 'order-revision-exception' && task.state === 'claimed'"
          :order-item-ids="changedItems(task.details)"
          @released="inbox.reload(); emit('changed')"
        />
        <details
          v-if="task.kind === 'order-revision-exception'"
          class="order-timeline"
        >
          <summary>Order timeline</summary>
          <OrderTimeline :order-id="task.subject.id" />
        </details>
      </li>
      <li
        v-for="alert in inbox.data.value?.alerts ?? []"
        :key="alert.id"
        class="alert"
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
.inbox li {
  padding-left: 8px;
  margin-bottom: 4px;
}
.inbox li.alert {
  border-left: 4px solid #c77700;
}
.inbox li.task {
  border-left: 4px solid #b3261e;
}
.inbox li.task[data-state='claimed'] {
  border-left-color: #2e7d32;
}
.inbox li.task[data-kind='revision-acknowledgment'] {
  border-left-width: 8px;
  padding: 6px 8px;
  background: #fff4e5;
  font-weight: 600;
}
</style>
