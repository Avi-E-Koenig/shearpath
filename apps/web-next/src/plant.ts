// Shared reads of the plant (#211): each one's query key and loader, so a view and the live updates
// it follows name the same data.
import { api, data, type Schemas } from './api/client';

export type Order = Schemas['OrderList'][number];
export type Lot = Schemas['LotList'][number];
export type Job = Schemas['CuttingJob'];

export const shortId = (id: string) => id.slice(0, 8);

export const ordersQuery = { queryKey: ['orders'], queryFn: () => data(api.GET('/api/v1/ordering/orders')) } as const;
export const lotsQuery = { queryKey: ['lots'], queryFn: () => data(api.GET('/api/v1/inventory/lots')) } as const;
export const profilesQuery = { queryKey: ['cutting-profiles'], queryFn: () => data(api.GET('/api/v1/planning/cutting-profiles')) } as const;
export const jobsQuery = { queryKey: ['jobs'], queryFn: () => data(api.GET('/api/v1/planning/cutting-jobs')) } as const;
export const jobQuery = (id: string) =>
  ({ queryKey: ['job', id], queryFn: () => data(api.GET('/api/v1/planning/cutting-jobs/{id}', { params: { path: { id } } })) }) as const;

/** An order's lineage: what was cut for it, from which sheets. */
export const loadLineage = (order: string, sourceSystem: string) =>
  data(api.GET('/api/v1/production/lineage', { params: { query: { order, sourceSystem } } }));

/** A time of day to the second, for inboxes and timelines. */
export const timeOfDay = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
