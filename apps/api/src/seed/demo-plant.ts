import {
  activeDemoWorkspaces,
  createWorkspace,
  currentDemoWorkspace,
  inUnitOfWork,
  type Database,
  retireWorkspace,
  type WorkspaceId,
} from '@shearpath/platform';
import { createCuttingProfile, type CreateCuttingProfile, listCuttingProfiles } from '@shearpath/planning';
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
 * The demo's cutting profile: an explicit simplification, not a claim about real machine
 * tolerances (Cutting Profile); three stages and any first-cut orientation, as the spike advised.
 */
export const DEMO_CUTTING_PROFILE: CreateCuttingProfile = {
  name: 'Demo: zero trim, zero kerf',
  kerfMm: 0,
  edgeTrimMm: 0,
  stages: 3,
  firstCut: 'any',
};

/**
 * Creates the demo workspace and its plant, unless a current one exists. The demo's own steps
 * (intake, import, ...) are left for the visitor. Returns the workspace and whether it is new.
 */
export async function seedDemoPlant(db: Database): Promise<{ workspaceId: WorkspaceId; created: boolean }> {
  const existing = await currentDemoWorkspace(db);
  if (existing) {
    // A demo workspace seeded before Planning existed gets the demo profile now.
    await inUnitOfWork(db, existing, async (tx) => {
      if ((await listCuttingProfiles(tx)).length === 0) await createCuttingProfile(tx, DEMO_CUTTING_PROFILE);
    });
    return { workspaceId: existing, created: false };
  }
  return { workspaceId: await createDemoPlant(db), created: true };
}

/** A new demo workspace with its plant, in one transaction: no visitor joins it half built. */
function createDemoPlant(db: Database): Promise<WorkspaceId> {
  return createWorkspace(db, { name: 'Demo plant', fictional: true }, async (tx) => {
    for (const location of DEMO_LOCATIONS) await createLocation(tx, location);
    await createCuttingProfile(tx, DEMO_CUTTING_PROFILE);
  });
}

/**
 * The demo reset (ADR 0015): replaces, never deletes. A freshly seeded workspace first, which new
 * sessions join from then on, then every other active demo workspace retired in favour of the
 * newest, each in its own transaction. Listing after creating, and keeping only the newest, leaves
 * one active workspace even when two resets overlap. A solve still running in a retired workspace
 * finishes there, where nothing reads it; queued ones are no longer claimed. A retirement that
 * fails is reported, and the rest still go ahead.
 */
export async function resetDemo(
  db: Database,
): Promise<{ workspaceId: WorkspaceId; retired: WorkspaceId[]; failed: { workspaceId: WorkspaceId; error: unknown }[] }> {
  await createDemoPlant(db);
  const [workspaceId, ...earlier] = await activeDemoWorkspaces(db);
  const retired: WorkspaceId[] = [];
  const failed: { workspaceId: WorkspaceId; error: unknown }[] = [];
  for (const old of earlier) {
    try {
      if (await retireWorkspace(db, old, workspaceId!)) retired.push(old);
    } catch (error) {
      failed.push({ workspaceId: old, error });
    }
  }
  return { workspaceId: workspaceId!, retired, failed };
}
