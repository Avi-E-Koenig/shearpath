<script setup lang="ts">
// The demo shell: the role switch picks the view, the live topics and the role every request acts in
// (ADR 0007, ADR 0022). The session comes before anything else, live updates included.
import type { DemoRole } from '@shearpath/contracts';
import { onMounted, ref, watch } from 'vue';
import { actAs, startSession } from './api.ts';
import { followWorkspace, lastLiveSeq, liveStatus, setLiveRole, startLive } from './live/use-live.ts';
import { loadLocations, loadStations } from './plant.ts';
import OperatorView from './views/OperatorView.vue';
import PlannerView from './views/PlannerView.vue';
import SupervisorView from './views/SupervisorView.vue';
import WarehouseView from './views/WarehouseView.vue';

const roles = ['planner', 'warehouse', 'operator', 'supervisor'] as const satisfies readonly DemoRole[];
const role = ref<DemoRole>('planner');
const api = ref<'checking' | 'ok' | 'unavailable'>('checking');
const ready = ref(false);

// Before the next view mounts and asks for its data in the new role.
watch(role, (next) => {
  actAs(next);
  setLiveRole(next);
});
actAs(role.value);

/** The workspace and the plant first, then the views and live updates; tried again until it works. */
async function start(failures = 0): Promise<void> {
  try {
    const response = await fetch('/api/v1/health');
    api.value = response.ok ? 'ok' : 'unavailable';
    await startSession();
    await Promise.all([loadLocations(), loadStations()]);
    startLive(role.value);
    followWorkspace();
    ready.value = true;
  } catch {
    api.value = 'unavailable';
    setTimeout(() => void start(failures + 1), Math.min(1000 * 2 ** failures, 15_000));
  }
}

onMounted(() => start());
</script>

<template>
  <header>
    <h1>Shearpath</h1>
    <label>
      Role
      <select v-model="role">
        <option
          v-for="r in roles"
          :key="r"
          :value="r"
        >
          {{ r }}
        </option>
      </select>
    </label>
    <p>
      API: {{ api }} · Live: <span data-testid="live-status">{{ liveStatus }}</span>
      <template v-if="lastLiveSeq">
        · last event <span data-testid="live-seq">#{{ lastLiveSeq }}</span>
      </template>
    </p>
  </header>
  <main v-if="ready">
    <PlannerView v-if="role === 'planner'" />
    <WarehouseView v-else-if="role === 'warehouse'" />
    <OperatorView v-else-if="role === 'operator'" />
    <SupervisorView v-else />
  </main>
</template>

<style>
body {
  font-family: system-ui, sans-serif;
  margin: 0 16px 32px;
  color: #1d1d1f;
  background: #fafafa;
}
header {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: baseline;
  border-bottom: 1px solid #ddd;
}
section {
  margin-top: 24px;
}
table {
  border-collapse: collapse;
  margin-top: 8px;
}
th,
td {
  text-align: left;
  padding: 4px 12px 4px 0;
  border-bottom: 1px solid #eee;
}
label {
  display: inline-flex;
  gap: 4px;
  margin: 4px 12px 4px 0;
}
fieldset label {
  display: flex;
}
[role='alert'] {
  color: #b00020;
}
</style>
