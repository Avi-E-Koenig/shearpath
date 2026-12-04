<script setup lang="ts">
// The workspace picker (#182): after signing in, an account in several workspaces picks one. A new
// session opens there and the page reloads into it.
import { ref } from 'vue';
import { ApiError, switchWorkspace } from '../api.ts';

defineProps<{ workspaces: { id: string; name: string }[] }>();

const busy = ref(false);
const error = ref<string>();

async function pick(id: string) {
  busy.value = true;
  error.value = undefined;
  try {
    await switchWorkspace(id);
    window.location.reload();
  } catch (failure) {
    error.value = failure instanceof ApiError ? failure.message : 'opening the workspace failed; try again';
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="picker"
    aria-labelledby="picker-title"
  >
    <h2 id="picker-title">
      Choose a workspace
    </h2>
    <ul>
      <li
        v-for="workspace in workspaces"
        :key="workspace.id"
      >
        <button
          type="button"
          :disabled="busy"
          @click="pick(workspace.id)"
        >
          {{ workspace.name }}
        </button>
      </li>
    </ul>
    <p v-if="workspaces.length === 0">
      None of your workspaces is open now; ask an administrator.
    </p>
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
  </section>
</template>

<style scoped>
.picker ul {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 320px;
}
.picker button {
  width: 100%;
  text-align: left;
  padding: 8px;
}
</style>
