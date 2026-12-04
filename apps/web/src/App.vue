<script setup lang="ts">
// The shell: the session first (ADR 0022). Out of demo mode without a live session, the sign-in
// page and nothing else; after signing in with a temporary password, only its change; with
// several workspaces, the picker (#182). Then the role switch, over the roles the session holds,
// picks the view, the live topics and the role every request acts in (ADR 0007, ADR 0022). The
// administrator's view (#185) shows only to a session holding that role: never in demo mode.
import type { DemoRole, Role } from '@shearpath/contracts';
import { computed, onMounted, ref, watch } from 'vue';
import { actAs, ApiError, type Session, signOut, startSession, switchWorkspace } from './api.ts';
import ChangePassword from './components/ChangePassword.vue';
import SignIn from './components/SignIn.vue';
import WorkspacePicker from './components/WorkspacePicker.vue';
import { followWorkspace, lastLiveSeq, liveStatus, setLiveRole, startLive } from './live/use-live.ts';
import { loadLocations, loadStations } from './plant.ts';
import OperatorView from './views/OperatorView.vue';
import PlannerView from './views/PlannerView.vue';
import SupervisorView from './views/SupervisorView.vue';
import AdminView from './views/AdminView.vue';
import WarehouseView from './views/WarehouseView.vue';

const business = ['planner', 'warehouse', 'operator', 'supervisor'] as const satisfies readonly DemoRole[];
const views = [...business, 'administrator'] as const satisfies readonly Role[];
const isBusiness = (role: Role): role is DemoRole => (business as readonly Role[]).includes(role);
const session = ref<Session>();
/** The roles with a view that the session holds, in the switch's order. */
const roles = computed(() => views.filter((view) => session.value?.roles.includes(view)));
const role = ref<Role>('planner');
/** Live updates serve the business roles' views; the administrator's has none of its own. */
const live = ref(false);
const api = ref<'checking' | 'ok' | 'unavailable'>('checking');
const phase = ref<'starting' | 'sign-in' | 'change-password' | 'pick' | 'ready'>('starting');
/** The password form, opened from the header. */
const changingPassword = ref(false);
const workspace = ref<string>();

// Before the next view mounts and asks for its data in the new role.
watch(role, (next) => {
  actAs(next);
  if (isBusiness(next)) setLiveRole(next);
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
    if (session.value.mustChangePassword) {
      phase.value = 'change-password';
      return;
    }
    if (session.value.workspaceId === null) {
      phase.value = 'pick';
      return;
    }
    workspace.value = session.value.workspaceId;
    const first = roles.value[0];
    if (!first) {
      phase.value = 'ready';
      return;
    }
    role.value = first;
    actAs(first);
    // The switch lists the business roles first: an administrator only needs neither the plant nor live updates.
    if (isBusiness(first)) {
      await Promise.all([loadLocations(), loadStations()]);
      startLive(first);
      followWorkspace();
      live.value = true;
    }
    phase.value = 'ready';
  } catch {
    api.value = 'unavailable';
    setTimeout(() => void start(failures + 1), Math.min(1000 * 2 ** failures, 15_000));
  }
}

/** Why the last workspace switch failed, if it did: shown beside the switch. */
const switchError = ref<string>();

/**
 * Switches workspace without the password: a new session there, and the page starts over in it.
 * A refusal leaves the current workspace as it was, selected again, and says why (as the picker does).
 */
async function switchTo(select: HTMLSelectElement) {
  switchError.value = undefined;
  try {
    await switchWorkspace(select.value);
    window.location.reload();
  } catch (failure) {
    select.value = workspace.value ?? '';
    switchError.value = failure instanceof ApiError ? failure.message : 'switching workspace failed; try again';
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
      API: {{ api }}<template v-if="phase === 'ready' && live">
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
      <label v-if="phase === 'ready' && session.workspaces.length > 1">
        Workspace
        <select
          :value="workspace"
          @change="switchTo($event.target as HTMLSelectElement)"
        >
          <option
            v-for="w in session.workspaces"
            :key="w.id"
            :value="w.id"
          >
            {{ w.name }}
          </option>
        </select>
      </label>
      <span
        v-if="switchError"
        role="alert"
        data-testid="switch-error"
      >{{ switchError }}</span>
      <span data-testid="account">{{ session.account.displayName }}</span>
      <button
        v-if="phase === 'ready'"
        type="button"
        @click="changingPassword = true"
      >
        Change password
      </button>
      <button
        type="button"
        @click="leave"
      >
        Sign out
      </button>
    </p>
  </header>
  <SignIn v-if="phase === 'sign-in'" />
  <ChangePassword
    v-else-if="phase === 'change-password' && session?.account"
    required
    :username="session.account.username"
  />
  <WorkspacePicker
    v-else-if="phase === 'pick' && session"
    :workspaces="session.workspaces"
  />
  <ChangePassword
    v-else-if="changingPassword && session?.account"
    :required="false"
    :username="session.account.username"
    @cancel="changingPassword = false"
  />
  <main v-else-if="phase === 'ready'">
    <p v-if="roles.length === 0">
      Your roles have no view here yet.
    </p>
    <PlannerView v-else-if="role === 'planner'" />
    <WarehouseView v-else-if="role === 'warehouse'" />
    <OperatorView v-else-if="role === 'operator'" />
    <SupervisorView v-else-if="role === 'supervisor'" />
    <AdminView
      v-else-if="role === 'administrator' && session?.account"
      :me="session.account.username"
    />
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
