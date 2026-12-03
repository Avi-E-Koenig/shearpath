import type { CuttingJob, CuttingJobSummary, Location, Lot, Order, OrderLineage, Station } from '@shearpath/contracts';
import type { z } from 'zod';
import { shallowRef } from 'vue';
import { get } from './api.ts';

// Shared reads and the demo plant's fixed places (the two-order scenario's locations).

export type LocationT = z.infer<typeof Location>;
export type StationT = z.infer<typeof Station>;
export type LotT = z.infer<typeof Lot>;
export type OrderT = z.infer<typeof Order>;
export type JobT = z.infer<typeof CuttingJob>;
export type JobSummaryT = z.infer<typeof CuttingJobSummary>;
export type LineageT = z.infer<typeof OrderLineage>;

/** The plant's locations, loaded once: they don't change during the demo. */
export const locations = shallowRef<LocationT[]>([]);

export async function loadLocations() {
  locations.value = await get<LocationT[]>('/ledger/locations');
}

export const locationCode = (id: string) => locations.value.find((location) => location.id === id)?.code ?? id.slice(0, 8);
export const locationId = (code: string) => locations.value.find((location) => location.code === code)?.id;

/** The plant's stations, loaded once, like its locations. */
export const stations = shallowRef<StationT[]>([]);

export async function loadStations() {
  stations.value = await get<StationT[]>('/production/stations');
}

/** A demo station by its code, until the operator picks theirs (#169). */
export const stationId = (code: string) => stations.value.find((station) => station.code === code)?.id;

export const loadLots = () => get<LotT[]>('/inventory/lots');
export const loadOrders = () => get<OrderT[]>('/ordering/orders');
export const loadJobs = () => get<JobSummaryT[]>('/planning/cutting-jobs');
export const loadJob = (id: string) => get<JobT>(`/planning/cutting-jobs/${id}`);
export const loadLineage = (sourceOrderId: string, sourceSystem: string) =>
  get<LineageT>(`/production/lineage?order=${encodeURIComponent(sourceOrderId)}&sourceSystem=${encodeURIComponent(sourceSystem)}`);

/** The sheets a released job uses: its released candidate's. */
export const releasedSheets = (job: JobT) => job.candidates.find((candidate) => candidate.id === job.releasedCandidateId)?.sheets;

export const shortId = (id: string) => id.slice(0, 8);
