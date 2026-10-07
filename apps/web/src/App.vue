<script setup lang="ts">
// The bare shell the role views will fill (#34). The role switch shapes the views; it is not
// security (ADR 0007).
import { onMounted, ref } from 'vue';

const roles = ['planner', 'warehouse', 'operator', 'supervisor'] as const;
const role = ref<(typeof roles)[number]>('planner');
const api = ref<'checking' | 'ok' | 'unavailable'>('checking');

onMounted(async () => {
  try {
    const response = await fetch('/api/v1/health');
    api.value = response.ok ? 'ok' : 'unavailable';
  } catch {
    api.value = 'unavailable';
  }
});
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
  </header>
  <main>
    <p>API: {{ api }}</p>
  </main>
</template>
