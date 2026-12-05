// A topic's events as TanStack Query work (ADR 0013): applying an event is refetching, since the
// REST read is the truth and the live client's job is that no change goes unnoticed. This replaces
// the Vue app's live resources, which reloaded on each event.
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { TopicHandler } from './live-client.ts';

/**
 * The handler for a view's topics: an event invalidates `keys` (TanStack coalesces the refetches),
 * and a re-query refetches them and fails if any load failed, so the live client joins again
 * instead of moving its cursor past state the view never loaded.
 *
 * Both first cancel a load already in flight: it may have read before the event or the gateway's
 * boundary, and TanStack hands a first load still in flight back as is instead of starting
 * another. (The Vue app's live resources loaded once more for the same reason.)
 */
export function queryHandler(queries: QueryClient, keys: readonly QueryKey[], onEvent: (seq: number) => void): TopicHandler {
  const fresh = (queryKey: QueryKey) => queries.cancelQueries({ queryKey }, { silent: true });
  return {
    apply: (event) => {
      onEvent(event.seq);
      for (const queryKey of keys) void fresh(queryKey).then(() => queries.invalidateQueries({ queryKey }));
    },
    requery: async () => {
      await Promise.all(keys.map(async (queryKey) => {
        await fresh(queryKey);
        await queries.refetchQueries({ queryKey, type: 'all' });
      }));
      const failed = keys.flatMap((queryKey) => queries.getQueryCache().findAll({ queryKey })).find((query) => query.state.status === 'error');
      if (failed) throw failed.state.error ?? new Error('a query failed to load');
    },
  };
}
