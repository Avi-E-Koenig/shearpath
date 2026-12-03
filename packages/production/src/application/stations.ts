import { Operation } from '@shearpath/contracts';
import type { WorkspaceTx } from '@shearpath/platform';
import { insertStation, selectStations, type Station } from '../infrastructure/production-sql.ts';
import { locationOf } from './commands.ts';

// Stations (Station): which input and output locations belong together, and the operations performed
// there. Locations stay in the Stock Ledger and don't know about stations.

export type CreateStation = Omit<Station, 'id'>;

/**
 * A new station on two existing locations. The database refuses a code or a location that another
 * station has, and an empty set of operations.
 */
export async function createStation(tx: WorkspaceTx, command: CreateStation): Promise<{ stationId: string }> {
  await locationOf(tx, command.inputLocationId, 'station_input', 'input');
  await locationOf(tx, command.outputLocationId, 'station_output', 'output');
  // A set: each operation once, in the one order the database's check accepts.
  const operations = Operation.options.filter((operation) => command.operations.includes(operation));
  return { stationId: await insertStation(tx, { ...command, operations }) };
}

/** The workspace's stations, by code. */
export const listStations = (tx: WorkspaceTx): Promise<Station[]> => selectStations(tx);
