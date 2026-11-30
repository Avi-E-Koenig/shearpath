import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getInbox, type NewAlert, raiseAlert } from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

async function setUp() {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  return { workspace, run };
}

const alert = (overrides: Partial<NewAlert> = {}): NewAlert => ({
  role: 'planner',
  kind: 'order-revision-pending',
  subject: { type: 'order', id: crypto.randomUUID() },
  message: 'O-101 revision 2 awaits approval: 8 → 6',
  details: { revision: 2 },
  ...overrides,
});

describe('alerts (Alert)', () => {
  it('raises an alert with AlertRaised, and lists it in its role’s inbox only', async () => {
    const { workspace, run } = await setUp();
    const raised = alert();
    const notificationId = await run((tx) => raiseAlert(tx, raised));
    expect(await run((tx) => getInbox(tx, { role: 'planner' }))).toEqual({
      alerts: [{ id: notificationId, ...raised, raisedAt: expect.any(String) }],
    });
    expect(await run((tx) => getInbox(tx, { role: 'supervisor' }))).toEqual({ alerts: [] });
    const recorded = await psql(db, `SELECT type || ' ' || (payload->>'notificationId') FROM platform.outbox_event WHERE workspace_id = '${workspace}'`);
    expect(recorded.trim()).toBe(`AlertRaised ${notificationId}`);
  });

  it('lists newest first, and narrows to a station: its own alerts and the role-wide ones', async () => {
    const { run } = await setUp();
    const folding = crypto.randomUUID();
    const guillotine = crypto.randomUUID();
    await run((tx) => raiseAlert(tx, alert({ role: 'operator', message: 'everywhere' })));
    await run((tx) => raiseAlert(tx, alert({ role: 'operator', stationId: folding, message: 'folding' })));
    await run((tx) => raiseAlert(tx, alert({ role: 'operator', stationId: guillotine, message: 'guillotine' })));
    const messages = async (stationId?: string) =>
      (await run((tx) => getInbox(tx, { role: 'operator', ...(stationId && { stationId }) }))).alerts.map((found) => found.message);
    expect(await messages(folding)).toEqual(['folding', 'everywhere']);
    expect(await messages()).toEqual(['guillotine', 'folding', 'everywhere']);
  });

  it('keeps alerts per workspace: row-level security hides another workspace’s', async () => {
    const mine = await setUp();
    const theirs = await setUp();
    await theirs.run((tx) => raiseAlert(tx, alert()));
    expect(await mine.run((tx) => getInbox(tx, { role: 'planner' }))).toEqual({ alerts: [] });
    expect((await theirs.run((tx) => getInbox(tx, { role: 'planner' }))).alerts).toHaveLength(1);
  });
});
