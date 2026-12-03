<script setup lang="ts">
// The shell: the session first (ADR 0022). Out of demo mode without a live session, the sign-in
// page and nothing else. Then the role switch, over the roles the session holds, picks the view,
// the live topics and the role every request acts in (ADR 0007, ADR 0022).
import type { DemoRole } from '@shearpath/contracts';
import { computed, onMounted, ref, watch } from 'vue';
import { actAs, ApiError, type Session, signOut, startSession } from './api.ts';
import SignIn from './components/SignIn.vue';
import { followWorkspace, lastLiveSeq, liveStatus, setLiveRole, startLive } from './live/use-live.ts';
import { loadLocations, loadStations } from './plant.ts';
import OperatorView from './views/OperatorView.vue';
import PlannerView from './views/PlannerView.vue';
import SupervisorView from './views/SupervisorView.vue';
import WarehouseView from './views/WarehouseView.vue';

const views = ['planner', 'warehouse', 'operator', 'supervisor'] as const satisfies readonly DemoRole[];
const session = ref<Session>();
/** The roles with a view that the session holds, in the switch's order. The administrator's view comes in #185. */
const roles = computed(() => views.filter((view) => session.value?.roles.includes(view)));
const role = ref<DemoRole>('planner');
const api = ref<'checking' | 'ok' | 'unavailable'>('checking');
const phase = ref<'starting' | 'sign-in' | 'ready'>('starting');

// Before the next view mounts and asks for its data in the new role.
watch(role, (next) => {
  actAs(next);
  setLiveRole(next);
});

/** The session and the plant first, then the views and live updates; tried again until it works. */
async function start(failures = 0): Promise<void> {
  try {
    const response = await fetch('/api/v1/health');
    api.value = response.ok ? 'ok' : 'unavailable';
    try {
      session.value = await startSession();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        phase.value = 'sign-in';
        return;
      }
      throw error;
    }
    const first = roles.value[0];
    if (!first) {
      phase.value = 'ready';
      return;
    }
    role.value = first;
    actAs(first);
    await Promise.all([loadLocations(), loadStations()]);
    startLive(first);
    followWorkspace();
    phase.value = 'ready';
  } catch {
    api.value = 'unavailable';
    setTimeout(() => void start(failures + 1), Math.min(1000 * 2 ** failures, 15_000));
  }
}

async function leave() {
  try {
    await signOut();
  } finally {
    window.location.reload();
  }
}

onMounted(() => start());
</script>

<template>
  <header>
    <h1>Shearpath</h1>
    <label v-if="phase === 'ready' && roles.length > 0">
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
      API: {{ api }}<template v-if="phase === 'ready'">
        · Live: <span data-testid="live-status">{{ liveStatus }}</span>
      </template>
      <template v-if="lastLiveSeq">
        · last event <span data-testid="live-seq">#{{ lastLiveSeq }}</span>
      </template>
    </p>
    <p
      v-if="session?.account"
      class="account"
    >
      <span data-testid="account">{{ session.account.displayName }}</span>
      <button
        type="button"
        @click="leave"
      >
        Sign out
      </button>
    </p>
  </header>
  <SignIn v-if="phase === 'sign-in'" />
  <main v-else-if="phase === 'ready'">
    <p v-if="roles.length === 0">
      Your roles have no view here yet.
    </p>
    <PlannerView v-else-if="role === 'planner'" />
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
.account {
  margin-left: auto;
  display: flex;
  gap: 8px;
  align-items: baseline;
}
[role='alert'] {
  color: #b00020;
}
</style>
