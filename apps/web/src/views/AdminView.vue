<script setup lang="ts">
// The administrator (#185, ADR 0022): their workspace's members. Create an account with a
// temporary password, add an existing account, change roles, remove, reset a password. Each
// change takes effect at once on the server: the member's sessions it ends are gone.
import { type CreatedMember, type Member, type MemberList, type PasswordReset, Role } from '@shearpath/contracts';
import { onMounted, reactive, ref } from 'vue';
import { ApiError, del, get, post, put } from '../api.ts';
import TemporaryPassword from '../components/TemporaryPassword.vue';

const props = defineProps<{ me: string }>();

const ROLES = Role.options;

/** The stable refusals in plain words; others show the server's own detail. */
const PLAIN: Record<string, string> = {
  'last-administrator': 'The workspace must keep an administrator who can sign in. Make someone else an administrator first.',
  'account-in-other-workspaces':
    "This account also belongs to a workspace you don't administer, so you can't reset its password. Only an administrator of all its workspaces can.",
  'own-password-reset': "You can't reset your own password. Use Change password at the top instead.",
  'username-taken': 'That username is taken. Choose another, or add the existing account below.',
  'already-a-member': 'That account is already a member of this workspace.',
  'account-not-found': 'No account has that username. Create it above instead.',
  'member-not-found': 'That person is no longer a member of this workspace.',
};

const plain = (failure: unknown) =>
  failure instanceof ApiError ? (PLAIN[failure.code] ?? failure.message) : 'the request failed; try again';

const members = ref<Member[]>([]);
const loadError = ref<string>();
const busy = ref(false);
/** The last refusal, and where it belongs: a form, or a member's row. */
const error = ref<{ where: string; message: string }>();
/** The password to show once; gone from the page's state when its dialog closes. */
const shown = ref<{ username: string; password: string; reason: 'created' | 'reset' }>();

const creating = reactive({ username: '', displayName: '', roles: [] as string[] });
const adding = reactive({ username: '', roles: [] as string[] });
/** The member whose roles are being edited, with the roles chosen so far. */
const editing = ref<{ accountId: string; roles: string[] }>();
/** The member awaiting a second click to be removed or reset. */
const confirming = ref<{ accountId: string; action: 'remove' | 'reset' }>();

async function load() {
  try {
    members.value = (await get<MemberList>('/admin/members')).members;
    loadError.value = undefined;
  } catch (failure) {
    loadError.value = plain(failure);
  }
}

/** Runs a change; a refusal is shown where it happened. True if it was done. */
async function change(where: string, command: () => Promise<unknown>): Promise<boolean> {
  busy.value = true;
  error.value = undefined;
  try {
    await command();
    return true;
  } catch (failure) {
    error.value = { where, message: plain(failure) };
    return false;
  } finally {
    busy.value = false;
    await load();
  }
}

async function create() {
  let created: CreatedMember | undefined;
  const done = await change('create', async () => {
    created = await post<CreatedMember>('/admin/members', { ...creating });
  });
  if (done && created) {
    shown.value = { username: created.member.username, password: created.temporaryPassword, reason: 'created' };
    Object.assign(creating, { username: '', displayName: '', roles: [] });
  }
}

async function add() {
  if (await change('add', () => post<Member>('/admin/members/existing', { ...adding }))) {
    Object.assign(adding, { username: '', roles: [] });
  }
}

/** Changing your own roles ends your own session here: the page starts over. */
async function saveRoles(member: Member) {
  const roles = editing.value!.roles;
  if (await change(member.accountId, () => put<Member>(`/admin/members/${member.accountId}/roles`, { roles }))) {
    editing.value = undefined;
    if (member.username === props.me) window.location.reload();
  }
}

async function remove(member: Member) {
  confirming.value = undefined;
  if (await change(member.accountId, () => del(`/admin/members/${member.accountId}`))) {
    if (member.username === props.me) window.location.reload();
  }
}

async function reset(member: Member) {
  confirming.value = undefined;
  let reply: PasswordReset | undefined;
  const done = await change(member.accountId, async () => {
    reply = await post<PasswordReset>(`/admin/members/${member.accountId}/password-reset`);
  });
  if (done && reply) shown.value = { username: member.username, password: reply.temporaryPassword, reason: 'reset' };
}

const status = (member: Member) => (member.disabled ? 'disabled' : member.mustChangePassword ? 'temporary password' : 'active');

onMounted(load);
</script>

<template>
  <section aria-labelledby="members-heading">
    <h2 id="members-heading">
      Members
    </h2>
    <p
      v-if="loadError"
      role="alert"
    >
      {{ loadError }}
    </p>
    <table>
      <thead>
        <tr><th>Username</th><th>Name</th><th>Roles</th><th>Status</th><th /></tr>
      </thead>
      <tbody>
        <tr
          v-for="member in members"
          :key="member.accountId"
          :data-member="member.username"
        >
          <td>
            {{ member.username }}<template v-if="member.username === props.me">
              (you)
            </template>
          </td>
          <td>{{ member.displayName }}</td>
          <td>
            <fieldset
              v-if="editing?.accountId === member.accountId"
              class="roles"
            >
              <legend>Roles of {{ member.username }}</legend>
              <label
                v-for="r in ROLES"
                :key="r"
              >
                <input
                  v-model="editing.roles"
                  type="checkbox"
                  :value="r"
                >
                {{ r }}
              </label>
            </fieldset>
            <template v-else>
              {{ member.roles.join(', ') }}
            </template>
          </td>
          <td>{{ status(member) }}</td>
          <td class="row-actions">
            <template v-if="editing?.accountId === member.accountId">
              <button
                type="button"
                :disabled="busy || editing.roles.length === 0"
                @click="saveRoles(member)"
              >
                Save roles
              </button>
              <button
                type="button"
                @click="editing = undefined"
              >
                Cancel
              </button>
            </template>
            <template v-else-if="confirming?.accountId === member.accountId">
              <span>{{ confirming.action === 'remove' ? `Remove ${member.username} from this workspace?` : `Reset ${member.username}'s password? Every session of the account ends.` }}</span>
              <button
                type="button"
                :disabled="busy"
                @click="confirming.action === 'remove' ? remove(member) : reset(member)"
              >
                {{ confirming.action === 'remove' ? 'Yes, remove' : 'Yes, reset' }}
              </button>
              <button
                type="button"
                @click="confirming = undefined"
              >
                Cancel
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                :disabled="busy"
                @click="editing = { accountId: member.accountId, roles: [...member.roles] }; confirming = undefined; error = undefined"
              >
                Change roles
              </button>
              <button
                type="button"
                :disabled="busy"
                @click="confirming = { accountId: member.accountId, action: 'reset' }; editing = undefined; error = undefined"
              >
                Reset password
              </button>
              <button
                type="button"
                :disabled="busy"
                @click="confirming = { accountId: member.accountId, action: 'remove' }; editing = undefined; error = undefined"
              >
                Remove
              </button>
            </template>
            <p
              v-if="error?.where === member.accountId"
              role="alert"
            >
              {{ error.message }}
            </p>
          </td>
        </tr>
      </tbody>
    </table>
  </section>

  <section aria-labelledby="create-heading">
    <h2 id="create-heading">
      Create an account
    </h2>
    <form
      class="member-form"
      @submit.prevent="create"
    >
      <label>
        Username
        <input
          v-model="creating.username"
          name="new-username"
          autocomplete="off"
          required
        >
      </label>
      <label>
        Name
        <input
          v-model="creating.displayName"
          name="new-display-name"
          autocomplete="off"
          maxlength="100"
          required
        >
      </label>
      <fieldset class="roles">
        <legend>Roles</legend>
        <label
          v-for="r in ROLES"
          :key="r"
        >
          <input
            v-model="creating.roles"
            type="checkbox"
            :value="r"
          >
          {{ r }}
        </label>
      </fieldset>
      <button
        type="submit"
        :disabled="busy || creating.roles.length === 0"
      >
        Create account
      </button>
      <p
        v-if="error?.where === 'create'"
        role="alert"
      >
        {{ error.message }}
      </p>
    </form>
  </section>

  <section aria-labelledby="add-heading">
    <h2 id="add-heading">
      Add an existing account
    </h2>
    <form
      class="member-form"
      @submit.prevent="add"
    >
      <label>
        Username
        <input
          v-model="adding.username"
          name="existing-username"
          autocomplete="off"
          required
        >
      </label>
      <fieldset class="roles">
        <legend>Roles</legend>
        <label
          v-for="r in ROLES"
          :key="r"
        >
          <input
            v-model="adding.roles"
            type="checkbox"
            :value="r"
          >
          {{ r }}
        </label>
      </fieldset>
      <button
        type="submit"
        :disabled="busy || adding.roles.length === 0"
      >
        Add member
      </button>
      <p
        v-if="error?.where === 'add'"
        role="alert"
      >
        {{ error.message }}
      </p>
    </form>
  </section>

  <TemporaryPassword
    v-if="shown"
    :username="shown.username"
    :password="shown.password"
    :reason="shown.reason"
    @close="shown = undefined"
  />
</template>

<style scoped>
.member-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: flex-end;
}
.roles {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  border: 1px solid #ddd;
}
.roles label {
  display: inline-flex;
  margin: 0;
}
.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
}
.row-actions p {
  flex-basis: 100%;
  margin: 4px 0;
}
</style>
