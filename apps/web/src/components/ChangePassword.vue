<script setup lang="ts">
// Changing the password (#182): required after signing in with a temporary password, when the app
// shows nothing else, or chosen from the header. Every session of the account ends; this page
// reloads into its new one.
import { ref } from 'vue';
import { ApiError, changePassword } from '../api.ts';

const props = defineProps<{ required: boolean; username: string }>();
const emit = defineEmits<{ cancel: [] }>();

const current = ref('');
const next = ref('');
const again = ref('');
const busy = ref(false);
const error = ref<string>();

async function submit() {
  error.value = undefined;
  if (next.value !== again.value) {
    error.value = 'the new passwords differ';
    return;
  }
  busy.value = true;
  try {
    await changePassword(current.value, next.value);
    window.location.reload();
  } catch (failure) {
    error.value = failure instanceof ApiError ? failure.message : 'changing the password failed; try again';
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="password"
    aria-labelledby="password-title"
    @submit.prevent="submit"
  >
    <h2 id="password-title">
      {{ props.required ? 'Choose your password' : 'Change password' }}
    </h2>
    <p v-if="props.required">
      You signed in with a temporary password. Choose your own to continue.
    </p>
    <!-- For password managers, which file the new password under this username. -->
    <input
      name="username"
      autocomplete="username"
      :value="props.username"
      readonly
      hidden
    >
    <label>
      {{ props.required ? 'Temporary password' : 'Current password' }}
      <input
        v-model="current"
        name="currentPassword"
        type="password"
        autocomplete="current-password"
        required
      >
    </label>
    <label>
      New password (12 to 128 characters)
      <input
        v-model="next"
        name="newPassword"
        type="password"
        autocomplete="new-password"
        minlength="12"
        maxlength="128"
        required
      >
    </label>
    <label>
      New password again
      <input
        v-model="again"
        name="newPasswordAgain"
        type="password"
        autocomplete="new-password"
        required
      >
    </label>
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <div class="actions">
      <button
        type="submit"
        :disabled="busy"
      >
        Change password
      </button>
      <button
        v-if="!props.required"
        type="button"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>
  </form>
</template>

<style scoped>
.password {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 320px;
  margin-top: 32px;
}
.password label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
}
.actions {
  display: flex;
  gap: 8px;
}
</style>
