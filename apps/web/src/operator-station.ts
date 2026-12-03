import { computed, ref } from 'vue';
import { stations, type StationT } from './plant.ts';

// The station the operator works at, remembered in this browser. By its code, never its id: a demo
// reset makes new ids, and the code finds the same station in the new workspace.

const KEY = 'shearpath.operator';

export interface OperatorSettings {
  readonly stationCode: string | undefined;
}
const DEFAULTS: OperatorSettings = { stationCode: undefined };

/** The stored settings over the defaults. Missing, malformed or unreadable storage is no choice, not a failure. */
export function readSettings(storage: () => Pick<Storage, 'getItem'>): OperatorSettings {
  try {
    const stored = JSON.parse(storage().getItem(KEY) ?? '{}') as Partial<Record<keyof OperatorSettings, unknown>> | null;
    return { ...DEFAULTS, ...(typeof stored?.stationCode === 'string' && { stationCode: stored.stationCode }) };
  } catch {
    return DEFAULTS;
  }
}

/** Storage that refuses the write leaves the choice in force until the page is reloaded. */
export function writeSettings(storage: () => Pick<Storage, 'setItem'>, settings: OperatorSettings): void {
  try {
    storage().setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not remembered.
  }
}

/** The remembered station, if the workspace has one of that code. */
export const chosenStation = (settings: OperatorSettings, among: readonly StationT[]): StationT | undefined =>
  among.find((station) => station.code === settings.stationCode);

const settings = ref(readSettings(() => window.localStorage));

/** The operator's station; undefined until they pick one the workspace has. */
export const operatorStation = computed(() => chosenStation(settings.value, stations.value));

export function pickStation(stationCode: string) {
  settings.value = { ...settings.value, stationCode };
  writeSettings(() => window.localStorage, settings.value);
}
