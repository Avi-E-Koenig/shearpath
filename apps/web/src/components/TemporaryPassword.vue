<script setup lang="ts">
// A temporary password, shown this once (#185): the server keeps only its hash. It lives in the
// Admin view's state only while this dialog is open: never in storage, the URL or the console.
import { onMounted, ref } from 'vue';

const props = defineProps<{ username: string; password: string; reason: 'created' | 'reset' }>();
const emit = defineEmits<{ close: [] }>();

const dialog = ref<HTMLDialogElement>();
const field = ref<HTMLInputElement>();
const copied = ref<'yes' | 'failed'>();

onMounted(() => dialog.value?.showModal());

async function copy() {
  try {
    await navigator.clipboard.writeText(props.password);
    copied.value = 'yes';
  } catch {
    // No clipboard here (an insecure origin, say): select it for the person to copy.
    field.value?.select();
    copied.value = 'failed';
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="temporary"
    aria-labelledby="temporary-title"
    @cancel.prevent="emit('close')"
  >
    <h2 id="temporary-title">
      Temporary password for {{ props.username }}
    </h2>
    <p>
      {{ props.reason === 'created' ? 'The account is ready.' : 'The password is reset, and every session of the account has ended.' }}
      Give this password to {{ props.username }}. It is shown only now: once you close this, it can't be shown again.
      They choose their own password when they sign in with it.
    </p>
    <label>
      Temporary password
      <input
        ref="field"
        :value="props.password"
        readonly
        autocomplete="off"
        spellcheck="false"
        data-testid="temporary-password"
        @focus="($event.target as HTMLInputElement).select()"
      >
    </label>
    <p
      v-if="copied"
      role="status"
    >
      {{ copied === 'yes' ? 'Copied.' : 'Copying failed: it is selected, copy it yourself.' }}
    </p>
    <div class="actions">
      <button
        type="button"
        @click="copy"
      >
        Copy
      </button>
      <button
        type="button"
        @click="emit('close')"
      >
        Close
      </button>
    </div>
  </dialog>
</template>

<style scoped>
.temporary {
  max-width: 420px;
}
.temporary label {
  display: flex;
  flex-direction: column;
}
.temporary input {
  font-family: ui-monospace, monospace;
  font-size: 1.1em;
}
.actions {
  display: flex;
  gap: 8px;
}
</style>
