import { demoActor } from '@shearpath/contracts';
import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainRefusal } from '@shearpath/platform';
import { acknowledgeTask, claimTask, createTask, getInbox, type NewAlert, type NewTask, raiseAlert, resolveTask, unresolvedTasksFor } from '../../src/index.ts';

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
    const claimed = await run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') }));
    expect(claimed).toMatchObject({ id: taskId, state: 'claimed', claimedBy: { role: 'planner', name: 'Dana' }, claimedAt: expect.any(String) });
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') })))).toBe('task-already-claimed');
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId, actor: demoActor('operator') })))).toBe('task-not-for-role');
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId: crypto.randomUUID(), actor: demoActor('planner') })))).toBe('task-not-found');
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([expect.objectContaining({ state: 'claimed' })]);
    expect(await psql(db, `SELECT payload->'claimedBy'->>'name' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskClaimed'`)).toBe('Dana\n');
  });

  it('records a demo claim as before: no user id, the role’s fictional person (#183)', async () => {
    const { workspace, run } = await setUp();
    const taskId = await run((tx) => createTask(tx, task()));
    await run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') }));
    expect(await psql(db, `SELECT claimed_by_role || ' ' || claimed_by_name || ' ' || coalesce(claimed_by_user_id::text, '-') FROM coordination.task WHERE id = '${taskId}'`)).toBe(
      'planner Dana -\n',
    );
    expect(await psql(db, `SELECT schema_version || ' ' || (payload->'claimedBy')::text FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskClaimed'`)).toBe(
      '2 {"name": "Dana", "role": "planner"}\n',
    );
  });

  it('records a signed-in claimant’s account and name, and lets another member with the role resolve the task (#183, #199)', async () => {
    const { workspace, run } = await setUp();
    const taskId = await run((tx) => createTask(tx, task()));
    const ada = { role: 'planner' as const, name: 'Ada Planner', userId: crypto.randomUUID() };
    const bo = { role: 'planner' as const, name: 'Bo Planner', userId: crypto.randomUUID() };
    const claimed = await run((tx) => claimTask(tx, { taskId, actor: ada }));
    expect(claimed.claimedBy).toEqual({ role: 'planner', name: 'Ada Planner' });
    expect(await psql(db, `SELECT claimed_by_name || ' ' || claimed_by_user_id FROM coordination.task WHERE id = '${taskId}'`)).toBe(`Ada Planner ${ada.userId}\n`);
    expect(await psql(db, `SELECT (payload->'claimedBy')::text FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskClaimed'`)).toBe(
      `{"name": "Ada Planner", "role": "planner", "userId": "${ada.userId}"}\n`,
    );
    // Another planner can't claim it again, nor can another role resolve it...
    expect(await refusalOf(run((tx) => claimTask(tx, { taskId, actor: bo })))).toBe('task-already-claimed');
    expect(await refusalOf(run((tx) => resolveTask(tx, { taskId, by: { ...bo, role: 'supervisor' }, resolution: 'done' })))).toBe('task-claimed-by-another');
    // ...but another planner can finish it: the claim records Ada, and doesn't lock the task to her.
    await run((tx) => resolveTask(tx, { taskId, by: bo, resolution: 'done' }));
    expect(await psql(db, `SELECT state || ' ' || claimed_by_name FROM coordination.task WHERE id = '${taskId}'`)).toBe('resolved Ada Planner\n');
  });

  it('lets exactly one of two racing claims win', async () => {
    const { run } = await setUp();
    const taskId = await run((tx) => createTask(tx, task()));
    const outcomes = await Promise.all([refusalOf(run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') }))), refusalOf(run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') })))]);
    expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1);
    expect(outcomes).toContain('task-already-claimed');
  });

  it('resolves only a task claimed by the acting role, and leaves it out of the inbox after', async () => {
    const { run } = await setUp();
    const raised = task();
    const taskId = await run((tx) => createTask(tx, raised));
    const resolve = (by: 'planner' | 'supervisor') => run((tx) => resolveTask(tx, { taskId, by: demoActor(by), resolution: 'released work order revision 2' }));
    expect(await refusalOf(resolve('planner'))).toBe('task-not-claimed');
    await run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') }));
    expect(await refusalOf(resolve('supervisor'))).toBe('task-claimed-by-another');
    await resolve('planner');
    expect(await refusalOf(resolve('planner'))).toBe('task-resolved');
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    // Resolved, the subject can have a new task of the kind.
    expect(await run((tx) => createTask(tx, raised))).not.toBe(taskId);
  });

  it('acknowledges changed instructions in one action, claiming and resolving as the station’s person', async () => {
    const { workspace, run } = await setUp();
    const stationId = crypto.randomUUID();
    const subject = { type: 'work_order' as const, id: crypto.randomUUID() };
    const raised = task({ role: 'operator', stationId, kind: 'revision-acknowledgment', subject, title: 'O-101: work order revision 2, 8 → 6.' });
    const taskId = await run((tx) => createTask(tx, raised));
    expect((await run((tx) => getInbox(tx, { role: 'operator', stationId }))).tasks).toEqual([expect.objectContaining({ id: taskId })]);
    expect((await run((tx) => unresolvedTasksFor(tx, subject))).map((found) => found.id)).toEqual([taskId]);
    expect(await refusalOf(run((tx) => acknowledgeTask(tx, { taskId, actor: demoActor('planner') })))).toBe('task-not-for-role');

    const acknowledged = await run((tx) => acknowledgeTask(tx, { taskId, actor: demoActor('operator') }));
    expect(acknowledged).toMatchObject({ state: 'resolved', claimedBy: { role: 'operator', name: 'Sam' }, resolution: 'acknowledged' });
    expect(await run((tx) => acknowledgeTask(tx, { taskId, actor: demoActor('operator') }))).toEqual(acknowledged);
    expect(await run((tx) => unresolvedTasksFor(tx, subject))).toEqual([]);
    expect(await psql(db, `SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskResolved'`)).toBe('1\n');

    const other = await run((tx) => createTask(tx, task()));
    expect(await refusalOf(run((tx) => acknowledgeTask(tx, { taskId: other, actor: demoActor('planner') })))).toBe('task-not-acknowledgment');
  });

  it('keeps tasks per workspace: row-level security hides another workspace’s', async () => {
    const mine = await setUp();
    const theirs = await setUp();
    const taskId = await theirs.run((tx) => createTask(tx, task()));
    expect((await mine.run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    expect(await refusalOf(mine.run((tx) => claimTask(tx, { taskId, actor: demoActor('planner') })))).toBe('task-not-found');
  });
});
