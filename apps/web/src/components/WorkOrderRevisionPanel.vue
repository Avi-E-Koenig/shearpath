<script setup lang="ts">
// Release B, Work Order Revision: under the planner's claimed revision exception, the proposed work
// order revision for each changed order item (the new quantity, and the unfolded parts split where
// they lie into what continues and what is held as surplus), and the button that releases it.
import type { WorkOrderRevisionProposal } from '@shearpath/contracts';
import type { z } from 'zod';
import { ApiError, get, post } from '../api.ts';
import { useAction } from '../action.ts';
import { useLiveResource } from '../live/use-live.ts';

type ProposalT = z.infer<typeof WorkOrderRevisionProposal>;

const props = defineProps<{ orderItemIds: string[] }>();
const emit = defineEmits<{ released: [] }>();
const action = useAction();

/** Each changed item's proposal, or why there is none (a refusal's detail). */
const proposals = useLiveResource(
  () =>
    Promise.all(
      props.orderItemIds.map((orderItemId) =>
        get<ProposalT>(`/planning/work-order-revisions/proposal?orderItemId=${orderItemId}`).then(
          (proposal) => ({ orderItemId, proposal }),
          (error: unknown) => ({ orderItemId, refused: error instanceof ApiError ? error.message : String(error) }),
        ),
      ),
    ),
  () => ['stock'],
);

async function release(proposal: ProposalT) {
  const released = await action.run(() => post('/planning/work-order-revisions', { orderItemId: proposal.orderItemId, quantity: proposal.quantity }));
  if (released) emit('released');
}
</script>

<template>
  <div class="revision-proposals">
    <div
      v-for="entry in proposals.data.value ?? []"
      :key="entry.orderItemId"
      data-testid="work-order-revision-proposal"
    >
      <template v-if="'proposal' in entry">
        Proposed work order revision {{ entry.proposal.revision }}: {{ entry.proposal.previousQuantity }} → {{ entry.proposal.quantity }}.
        At {{ entry.proposal.split.locationCode }}, split {{ entry.proposal.split.pieces }}:
        {{ entry.proposal.split.continuing }} continue, {{ entry.proposal.split.surplus }} held as surplus.
        <button
          :disabled="action.busy.value"
          @click="release(entry.proposal)"
        >
          Release revision {{ entry.proposal.revision }}
        </button>
      </template>
      <template v-else>
        No work order revision to propose: {{ entry.refused }}
      </template>
    </div>
    <p
      v-if="action.error.value"
      role="alert"
    >
      {{ action.error.value }}
    </p>
  </div>
</template>
