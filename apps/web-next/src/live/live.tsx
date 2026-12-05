'use client';
// Live updates in React (ADR 0013): one LiveClient for the page, started once the session is in a
// workspace with a business role, and views that follow topics with `useLive`. Applying an event
// is refetching the view's queries (query-handler.ts). The rejoin and reload behavior is the Vue
// app's: a retired workspace or an ended session sends the page back through GET /session.
import type { DemoRole, LiveTopic } from '@shearpath/contracts';
import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { rejoinWorkspace, sessionChanging, stillJoined } from '../api/client';
import { LiveClient, type LiveStatus } from './live-client.ts';
import { queryHandler } from './query-handler';

interface Live {
  client?: LiveClient;
  status: LiveStatus;
  /** The highest seq applied on any topic, shown so a person (and a test) can see live updates land. */
  lastSeq: number;
  seen(seq: number): void;
}

/** The page's one live client, outside React: the provider starts and stops it, and components read it. */
const running = {
  client: undefined as LiveClient | undefined,
  listeners: new Set<() => void>(),
  set(client: LiveClient | undefined) {
    this.client = client;
    for (const listener of this.listeners) listener();
  },
  subscribe(listener: () => void) {
    running.listeners.add(listener);
    return () => {
      running.listeners.delete(listener);
    };
  },
};

const LiveContext = createContext<Live>({ status: 'connecting', lastSeq: 0, seen: () => undefined });

/**
 * Runs the page's live client in `role`: the acting role, or on the administrator's view (which
 * has no live topics) the session's first business role. A session holding no business role
 * passes none, and never starts one.
 */
export function LiveProvider({ role, children }: { role: DemoRole | undefined; children: ReactNode }) {
  const client = useSyncExternalStore(
    running.subscribe,
    () => running.client,
    () => undefined,
  );
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [lastSeq, setLastSeq] = useState(0);
  const started = role !== undefined;
  // The role the client starts in; later changes reach it through setRole below.
  const startingRole = useEffectEvent(() => role);

  useEffect(() => {
    const first = startingRole();
    if (!started || !first) return;
    const socket = io({ transports: ['websocket'], autoConnect: false });
    const live = new LiveClient(socket, first, { rejoinWorkspace, onStatus: setStatus });
    // WorkspaceRetired: a demo reset replaced this workspace; join the new one (ADR 0015). Re-querying
    // asks the session, since a retirement numbered before the subscribe's boundary is not replayed.
    const unfollow = live.follow('workspace', {
      apply: (event) => {
        if (event.type === 'WorkspaceRetired') void rejoinWorkspace();
      },
      requery: async () => {
        // Not while a session change is in flight: it loads the page itself once its new cookie arrives (#204).
        if (!(await stillJoined()) && !sessionChanging()) window.location.reload();
      },
    });
    running.set(live);
    return () => {
      unfollow();
      live.stop();
      running.set(undefined);
    };
  }, [started]);

  useEffect(() => {
    if (role) client?.setRole(role);
  }, [client, role]);

  const seen = useCallback((seq: number) => setLastSeq((last) => Math.max(last, seq)), []);
  return <LiveContext.Provider value={{ client, status, lastSeq: client ? lastSeq : 0, seen }}>{children}</LiveContext.Provider>;
}

/** The live status and the last event seen, for the header; `active` is false where live updates don't run. */
export function useLiveStatus() {
  const { client, status, lastSeq } = useContext(LiveContext);
  return { active: client !== undefined, status, lastSeq };
}

/**
 * Keeps `keys` current while the calling view shows: each of `topics` is followed, an event
 * refetches the queries, and a topic's re-query loads them before the live client moves on.
 */
export function useLive(topics: readonly LiveTopic[], keys: readonly QueryKey[]) {
  const { client, seen } = useContext(LiveContext);
  const queries = useQueryClient();
  const topicList = topics.join(' ');
  const keyList = JSON.stringify(keys);

  useEffect(() => {
    if (!client) return;
    const handler = queryHandler(queries, JSON.parse(keyList) as QueryKey[], seen);
    const unfollow = (topicList ? (topicList.split(' ') as LiveTopic[]) : []).map((topic) => client.follow(topic, handler));
    return () => {
      for (const stop of unfollow) stop();
    };
  }, [client, queries, seen, topicList, keyList]);
}
