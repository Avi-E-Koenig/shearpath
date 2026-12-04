import type { DemoRole, LiveTopic } from '@shearpath/contracts';
import { io } from 'socket.io-client';
import { onScopeDispose, type Ref, ref, shallowRef, watch } from 'vue';
import { rejoinWorkspace, sessionChanging, stillJoined } from '../api.ts';
import { LiveClient, type LiveStatus } from './live-client.ts';

// Vue's view of live updates: one LiveClient for the page, and live resources that reload over
// REST when their topics change. Applying an event is reloading: the REST read is the truth, and
// the live client's job is that no change goes unnoticed (ADR 0013).

export const liveStatus = ref<LiveStatus>('connecting');
/** The highest seq applied on any topic, shown so a person (and a test) can see live updates land. */
export const lastLiveSeq = ref(0);

let client: LiveClient | undefined;

export function startLive(role: DemoRole) {
  const socket = io({ transports: ['websocket'], autoConnect: false });
  client = new LiveClient(socket, role, {
    rejoinWorkspace,
    onStatus: (status) => {
      liveStatus.value = status;
    },
  });
}

/**
 * WorkspaceRetired: a demo reset replaced this workspace; join the new one (ADR 0015). Re-querying
 * asks the session, since a retirement numbered before the subscribe's boundary is not replayed.
 */
export function followWorkspace() {
  client?.follow('workspace', {
    apply: (event) => {
      if (event.type === 'WorkspaceRetired') void rejoinWorkspace();
    },
    requery: async () => {
      // Not while a session change is in flight: it reloads itself once its new cookie arrives (#204).
      if (!(await stillJoined()) && !sessionChanging()) window.location.reload();
    },
  });
}

export function setLiveRole(role: DemoRole) {
  client?.setRole(role);
}

export interface LiveResource<T> {
  readonly data: Ref<T | undefined>;
  readonly error: Ref<string | undefined>;
  reload(): Promise<void>;
}

/**
 * `load` kept current: loaded now, and again whenever one of `topics()` has an event (coalesced)
 * or must be re-queried. The topics are followed while the calling component lives.
 */
export function useLiveResource<T>(load: () => Promise<T>, topics: () => LiveTopic[]): LiveResource<T> {
  const data = shallowRef<T>();
  const error = ref<string>();
  let pending: Promise<void> | undefined;
  let again = false;

  const reload = async (): Promise<void> => {
    if (pending) {
      again = true;
      return pending;
    }
    pending = (async () => {
      do {
        again = false;
        try {
          data.value = await load();
          error.value = undefined;
        } catch (failure) {
          error.value = (failure as Error).message;
        }
      } while (again);
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };

  const handler = {
    apply: (event: { seq: number }) => {
      lastLiveSeq.value = Math.max(lastLiveSeq.value, event.seq);
      void reload();
    },
    // A failed load must fail the join, so the live client tries again instead of moving on.
    requery: async () => {
      await reload();
      if (error.value) throw new Error(error.value);
    },
  };
  let unfollow: (() => void)[] = [];
  watch(
    () => topics().join(' '),
    () => {
      for (const stop of unfollow) stop();
      unfollow = client ? topics().map((topic) => client!.follow(topic, handler)) : [];
      // Loaded now, live or not; a topic's own re-query loads it again once it has joined.
      void reload();
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    for (const stop of unfollow) stop();
  });
  return { data, error, reload };
}
