import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addMembership, createAccount } from '@shearpath/auth';
import { createTask } from '@shearpath/coordination';
import { psql, scratchDatabases } from '@shearpath/db';
import { createWorkspace, type Database, inUnitOfWork } from '@shearpath/platform';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { SESSION_COOKIE } from '../../src/http/workspace.ts';

// #183 out of demo mode, as prod runs it: what a signed-in person does records their account and
// display name beside the role. (The demo record is checked in balance-table.test.ts.)

const PASSWORD = 'a perfectly fine passphrase';
const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let appPool: Database;
let authPool: Database;

beforeAll(async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  db = await scratch.migrated();
  appPool = await scratch.pool(db, 'shearpath_app');
  authPool = await scratch.pool(db, 'shearpath_auth');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(appPool)
    .overrideProvider(AUTH_DATABASE)
    .useValue(authPool)
    .compile();
  app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
  await scratch.cleanUp();
  vi.unstubAllEnvs();
});

const http = () => request(app.getHttpServer());

/** A planner account in the workspace, signed in: its id and session cookie. */
async function planner(workspaceId: Awaited<ReturnType<typeof createWorkspace>>, displayName: string) {
  const username = `planner-${randomUUID().slice(0, 8)}`;
  const { accountId } = await createAccount(authPool, { username, displayName, password: PASSWORD, mustChangePassword: false });
  await addMembership(authPool, { accountId, workspaceId, roles: ['planner'] });
  const response = await http().post('/api/v1/session/sign-in').send({ username, password: PASSWORD }).expect(200);
  const cookie = ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((line) => line.startsWith(`${SESSION_COOKIE}=`))!.split(';')[0]!;
  return { accountId, cookie };
}

const claim = (cookie: string, taskId: string) =>
  http().post(`/api/v1/coordination/tasks/${taskId}/claim`).set('Cookie', cookie).set('Acting-Role', 'planner').set('Idempotency-Key', randomUUID());

describe('the signed-in actor (#183)', () => {
  it('records the claimant’s account id and display name, in the table, the event and the task', async () => {
    const workspaceId = await createWorkspace(appPool, { name: 'Actors plant', fictional: false });
    const ada = await planner(workspaceId, 'Ada Planner');
    const bo = await planner(workspaceId, 'Bo Planner');
    const taskId = await inUnitOfWork(appPool, workspaceId, (tx) =>
      createTask(tx, {
        role: 'planner',
        kind: 'order-revision-exception',
        subject: { type: 'order', id: randomUUID() },
        title: 'O-101 revision 2 is approved while in production: 8 → 6. Reconcile its work orders.',
        details: { revision: 2 },
      }),
    );

    const claimed = await claim(ada.cookie, taskId).expect(200);
    expect(claimed.body).toMatchObject({ id: taskId, state: 'claimed', claimedBy: { role: 'planner', name: 'Ada Planner' } });
    expect(await psql(db, `SELECT claimed_by_role || ' ' || claimed_by_name || ' ' || claimed_by_user_id FROM coordination.task WHERE id = '${taskId}'`)).toBe(
      `planner Ada Planner ${ada.accountId}\n`,
    );
    expect(await psql(db, `SELECT schema_version || ' ' || (payload->'claimedBy')::text FROM platform.outbox_event WHERE type = 'TaskClaimed'`)).toBe(
      `2 {"name": "Ada Planner", "role": "planner", "userId": "${ada.accountId}"}\n`,
    );

    // Another planner sees who holds it, by name.
    const refused = await claim(bo.cookie, taskId).expect(409);
    expect(refused.body).toMatchObject({ code: 'task-already-claimed', detail: 'the task was already claimed by Ada Planner (planner)' });
  });
});
