import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainRefusal } from '@shearpath/platform';
import { claimTask, createTask, getInbox, type NewAlert, type NewTask, raiseAlert, resolveTask } from '../../src/index.ts';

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
      tasks: [],
      alerts: [{ id: notificationId, ...raised, raisedAt: expect.any(String) }],
    });
    expect(await run((tx) => getInbox(tx, { role: 'supervisor' }))).toEqual({ tasks: [], alerts: [] });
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
    expect(await mine.run((tx) => getInbox(tx, { role: 'planner' }))).toEqual({ tasks: [], alerts: [] });
    expect((await theirs.run((tx) => getInbox(tx, { role: 'planner' }))).alerts).toHaveLength(1);
  });
});

const task = (overrides: Partial<NewTask> = {}): NewTask => ({
  role: 'planner',
  kind: 'order-revision-exception',
  subject: { type: 'order', id: crypto.randomUUID() },
  title: 'O-101 revision 2 is approved while in production: 8 → 6. Reconcile its work orders.',
  details: { revision: 2 },
  ...overrides,
});
const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );

describe('tasks (Task, Task Claims and Handoff)', () => {
  it('creates an open task in its role’s inbox, and keeps one unresolved task per kind and subject', async () => {
    const { workspace, run } = await setUp();
    const raised = task();
    const taskId = await run((tx) => createTask(tx, raised));
    expect(await run((tx) => createTask(tx, raised))).toBe(taskId);
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([
      { id: taskId, ...raised, state: 'open', createdAt: expect.any(String) },
    ]);
    expect((await run((tx) => getInbox(tx, { role: 'operator' }))).tasks).toEqual([]);
    expect(await psql(db, `SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskCreated'`)).toBe('1\n');
  });

  it("claims a task for the role's fictional person, once", async () => {
    const { workspace, run } = await setUp();
    const taskId = await run((tx) => createTask(tx, task()));
    const claimed = await run((tx) => claimTask(tx, { taskId, role: 'planner' }));
    expect(claimed).toMatchObject({ id: taskId, state: 'claimed', claimedBy: { role: 'planner', name: 'Dana' }, claimedAt: expect.any(String) });
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId, role: 'planner' })))).toBe('task-already-claimed');
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId, role: 'operator' })))).toBe('task-not-for-role');
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId: crypto.randomUUID(), role: 'planner' })))).toBe('task-not-found');
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([expect.objectContaining({ state: 'claimed' })]);
    expect(await psql(db, `SELECT payload->'claimedBy'->>'name' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskClaimed'`)).toBe('Dana\n');
  });

  it('lets exactly one of two racing claims win', async () => {
    const { run } = await setUp();
    const taskId = await run((tx) => createTask(tx, task()));
    const outcomes = await Promise.all([refusalOf(run((tx) => claimTask(tx, { taskId, role: 'planner' }))), refusalOf(run((tx) => claimTask(tx, { taskId, role: 'planner' })))]);
    expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1);
    expect(outcomes).toContain('task-already-claimed');
  });

  it('resolves only a task claimed by the acting role, and leaves it out of the inbox after', async () => {
    const { run } = await setUp();
    const raised = task();
    const taskId = await run((tx) => createTask(tx, raised));
    const resolve = (by: 'planner' | 'supervisor') => run((tx) => resolveTask(tx, { taskId, by, resolution: 'released work order revision 2' }));
    expect(await refusalOf(resolve('planner'))).toBe('task-not-claimed');
    await run((tx) => claimTask(tx, { taskId, role: 'planner' }));
    expect(await refusalOf(resolve('supervisor'))).toBe('task-claimed-by-another');
    await resolve('planner');
    expect(await refusalOf(resolve('planner'))).toBe('task-resolved');
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    // Resolved, the subject can have a new task of the kind.
    expect(await run((tx) => createTask(tx, raised))).not.toBe(taskId);
  });

  it('keeps tasks per workspace: row-level security hides another workspace’s', async () => {
    const mine = await setUp();
    const theirs = await setUp();
    const taskId = await theirs.run((tx) => createTask(tx, task()));
    expect((await mine.run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    expect(await refusalOf(mine.run((tx) => claimTask(tx, { taskId, role: 'planner' })))).toBe('task-not-found');
  });
});
