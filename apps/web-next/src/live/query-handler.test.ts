import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { queryHandler } from './query-handler';

const envelope = (seq: number) => ({ topic: 'stock', seq, type: 'StockMoved', occurredAt: '2026-12-05T00:00:00Z', payload: {} }) as never;

/** A client with one cached query whose loads the test counts, failing while `failing` is set. */
function setup() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const state = { loads: 0, failing: false };
  const load = vi.fn(async () => {
    state.loads++;
    if (state.failing) throw new Error('down');
    return state.loads;
  });
  return { queries, state, load };
}

describe('queryHandler', () => {
  it('reloads the view’s queries on an event, and reports its seq', async () => {
    const { queries, load } = setup();
    // A view showing the query: invalidation refetches what's on screen.
    const unsubscribe = new QueryObserver(queries, { queryKey: ['lots'], queryFn: load }).subscribe(() => undefined);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    const seen: number[] = [];
    const handler = queryHandler(queries, [['lots']], (seq) => seen.push(seq));

    handler.apply(envelope(7));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(seen).toEqual([7]);
    await vi.waitFor(() => expect(queries.getQueryData(['lots'])).toBe(2));
    unsubscribe();
  });

  it('re-queries every key, and fails while a load fails, so the live client joins again', async () => {
    const { queries, state, load } = setup();
    await queries.fetchQuery({ queryKey: ['orders'], queryFn: load });
    await queries.fetchQuery({ queryKey: ['jobs'], queryFn: load });
    const handler = queryHandler(queries, [['orders'], ['jobs']], () => undefined);

    await handler.requery();
    expect(load).toHaveBeenCalledTimes(4);

    state.failing = true;
    await expect(handler.requery()).rejects.toThrow('down');
    state.failing = false;
    await expect(handler.requery()).resolves.toBeUndefined();
  });

  it('re-queries afresh when a first load is still in flight, since it may have read before the boundary', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let version = 0;
    let started = 0;
    const load = async () => {
      started++;
      const read = version;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return read;
    };
    const unsubscribe = new QueryObserver(queries, { queryKey: ['jobs'], queryFn: load }).subscribe(() => undefined);
    await vi.waitFor(() => expect(started).toBe(1));
    // The gateway fixes the boundary after the view's first read began: state changed in between.
    version = 1;
    await queryHandler(queries, [['jobs']], () => undefined).requery();
    expect(queries.getQueryData(['jobs'])).toBe(1);
    unsubscribe();
  });
});
