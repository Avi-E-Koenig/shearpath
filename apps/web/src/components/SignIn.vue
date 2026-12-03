<script setup lang="ts">
// The sign-in page (ADR 0022): out of demo mode, without a live session, the app shows only this.
// A device counts as shared unless the person says it isn't: a shared device's session ends after
// a short idle time.
import { ref } from 'vue';
import { ApiError, signIn } from '../api.ts';

const username = ref('');
const password = ref('');
const sharedDevice = ref(true);
const busy = ref(false);
const error = ref<string>();

async function submit() {
  busy.value = true;
  error.value = undefined;
  try {
    await signIn(username.value, password.value, sharedDevice.value);
    // Start over in the new session: its workspace, its roles, its live updates.
    window.location.reload();
  } catch (failure) {
    error.value = failure instanceof ApiError ? failure.message : 'signing in failed; try again';
    password.value = '';
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="sign-in"
    aria-labelledby="sign-in-title"
    @submit.prevent="submit"
  >
    <h2 id="sign-in-title">
      Sign in
    </h2>
    <label>
      Username
      <input
        v-model="username"
        name="username"
        autocomplete="username"
        autocapitalize="none"
        spellcheck="false"
        required
      >
    </label>
    <label>
      Password
      <input
        v-model="password"
        name="password"
        type="password"
        autocomplete="current-password"
        required
      >
    </label>
    <label class="check">
      <input
        v-model="sharedDevice"
        name="sharedDevice"
        type="checkbox"
      >
      This is a shared device (signs out after a short idle time)
    </label>
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <button
      type="submit"
      :disabled="busy"
    >
      Sign in
    </button>
  </form>
</template>

<style scoped>
.sign-in {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 320px;
  margin-top: 32px;
}
.sign-in label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
}
.sign-in label.check {
  flex-direction: row;
  align-items: center;
}
.sign-in button {
  align-self: flex-start;
}
</style>
