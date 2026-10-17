import { createWorkspace, currentDemoWorkspace, type Database, inUnitOfWork, type WorkspaceId } from '@shearpath/platform';
import { createLocation, type LocationType } from '@shearpath/stock-ledger';

/** The two-order scenario's plant (Two-Order Guillotine Scenario): every location it touches. */
export const DEMO_LOCATIONS: { code: string; name: string; type: LocationType }[] = [
  { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' },
  { code: 'in-transit', name: 'In transit', type: 'in_transit' },
  { code: 'guillotine-in', name: 'Guillotine input', type: 'station_input' },
  { code: 'guillotine-out', name: 'Guillotine output', type: 'station_output' },
  { code: 'folding-in', name: 'Folding input', type: 'station_input' },
  { code: 'folding-out', name: 'Folding output', type: 'station_output' },
  { code: 'finished-goods', name: 'Finished goods', type: 'finished_goods' },
  { code: 'scrap', name: 'Scrap bin', type: 'scrap' },
];

/**
 * Creates the demo workspace and its plant, unless a current one exists. The demo's own steps
 * (intake, import, ...) are left for the visitor. Returns the workspace and whether it is new.
 */
export async function seedDemoPlant(db: Database): Promise<{ workspaceId: WorkspaceId; created: boolean }> {
  const existing = await currentDemoWorkspace(db);
  if (existing) return { workspaceId: existing, created: false };
  const workspaceId = await createWorkspace(db, { name: 'Demo plant', fictional: true });
  await inUnitOfWork(db, workspaceId, async (tx) => {
    for (const location of DEMO_LOCATIONS) await createLocation(tx, location);
  });
  return { workspaceId, created: true };
}
