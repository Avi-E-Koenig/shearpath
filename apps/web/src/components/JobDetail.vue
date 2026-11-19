<script setup lang="ts">
// One cutting job for the planner, live on its `job:` topic: candidates, live solves, release and
// the reservation that follows it.
import { post } from '../api.ts';
import { useAction } from '../action.ts';
import { useLiveResource } from '../live/use-live.ts';
import { loadJob, shortId } from '../plant.ts';

const props = defineProps<{ jobId: string }>();
const emit = defineEmits<{ changed: [] }>();

const job = useLiveResource(() => loadJob(props.jobId), () => [`job:${props.jobId}`]);
const action = useAction();

async function act(path: string, body: unknown = {}) {
  await action.run(() => post(`/planning/cutting-jobs/${props.jobId}${path}`, body));
  await job.reload();
  emit('changed');
}
</script>

<template>
  <section
    v-if="job.data.value"
    :aria-label="`Cutting job ${shortId(jobId)}`"
  >
    <h3>Job {{ shortId(jobId) }} — {{ job.data.value.status }}</h3>
    <p v-if="job.data.value.status === 'draft'">
      <button
        :disabled="action.busy.value"
        @click="act('/solve', { mode: 'interactive' })"
      >
        Solve again
      </button>
    </p>
    <p
      v-if="action.error.value"
      role="alert"
    >
      {{ action.error.value }}
    </p>

    <h4>Candidates</h4>
    <table>
      <thead>
        <tr><th>Source</th><th>Sheets</th><th /></tr>
      </thead>
      <tbody>
        <tr
          v-for="candidate in job.data.value.candidates"
          :key="candidate.id"
          :data-source="candidate.source"
        >
          <td>{{ candidate.source }}</td>
          <td>{{ candidate.sheets }}</td>
          <td>
            <button
              v-if="job.data.value.status === 'draft'"
              :disabled="action.busy.value"
              @click="act('/release', { candidateId: candidate.id })"
            >
              Release
            </button>
            <span v-else-if="job.data.value.releasedCandidateId === candidate.id">released</span>
          </td>
        </tr>
      </tbody>
    </table>

    <h4>Solves</h4>
    <ul>
      <li
        v-for="solve in job.data.value.solves"
        :key="solve.id"
      >
        {{ solve.state }}<template v-if="solve.stopReason">
          ({{ solve.stopReason }})
        </template><template v-if="solve.failure">
          — {{ solve.failure }}
        </template>
      </li>
      <li v-if="job.data.value.solves.length === 0">
        none yet
      </li>
    </ul>

    <p v-if="job.data.value.status === 'released'">
      Reservation: {{ job.data.value.reservation.status }}
      <template v-if="job.data.value.reservation.status === 'awaiting'">
        — {{ job.data.value.reservation.refusal.detail }}
        <button
          :disabled="action.busy.value"
          @click="act('/reserve')"
        >
          Retry reservation
        </button>
      </template>
    </p>
  </section>
</template>
