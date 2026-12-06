import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { psql, scratchDatabases } from '@shearpath/db';
import { reserve } from '@shearpath/inventory';
import { listCuttingProfiles } from '@shearpath/planning';
import { createStation, listStations } from '@shearpath/production';
import { createLocation, listLocations } from '@shearpath/stock-ledger';
import { addMembership, createAccount, openSession } from '@shearpath/auth';
import { createWorkspace, type Database, inUnitOfWork, WorkspaceId } from '@shearpath/platform';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { DEMO_LOCATIONS, seedDemoPlant } from '../../src/seed/demo-plant.ts';
import { actingAgent } from './acting-agent.ts';

// The REST API end to end (ADR 0012): sessions, the Idempotency-Key, problem details and the
// zod contracts, against a migrated scratch database as shearpath_app.

const scratch = scratchDatabases();
let db: string;
let app: INestApplication;
let pool: Database;
let authPool: Database;

beforeAll(async () => {
  db = await scratch.migrated();
  pool = await scratch.pool(db, 'shearpath_app');

  authPool = await scratch.pool(db, 'shearpath_auth');
  await seedDemoPlant(pool);
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(pool)
    .overrideProvider(AUTH_DATABASE)
    .useValue(authPool)
    .compile();
  app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
  await scratch.cleanUp();
});

/** The cookie a response set by name, with its attributes. */
const setCookie = (response: request.Response, name = 'shearpath_session') =>
  ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith(`${name}=`));
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

/** The session token in a response's cookie. */
const tokenOf = (response: request.Response) => setCookie(response)!.split(';')[0]!.slice('shearpath_session='.length);

/** A visitor: a cookie jar that has joined the demo through GET /session. */
async function visitor() {
  const agent = actingAgent(app);
  const session = await agent.get('/api/v1/session').expect(200);
  const locations = await agent.get('/api/v1/ledger/locations').expect(200);
  const at = (code: string) => (locations.body as { id: string; code: string }[]).find((l) => l.code === code)!.id;
  const stations = await agent.get('/api/v1/production/stations').expect(200);
  const station = (code: string) => (stations.body as { id: string; code: string }[]).find((s) => s.code === code)!.id;
  return { agent, workspaceId: session.body.workspaceId as string, token: tokenOf(session), at, station };
}

const intake = (locationId: string, sheets = 10) => ({
  locationId,
  sheets,
  material: 'aluminium',
  thicknessMm: 2,
  widthMm: 1000,
  lengthMm: 1500,
});

describe('the session cookie (ADR 0022)', () => {
  it('gives a new visitor a session in the demo workspace: an opaque, httpOnly, host-only cookie', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/session').expect(200);
    expect(response.body).toEqual({ workspaceId: expect.any(String), account: null, roles: ['planner', 'warehouse', 'operator', 'supervisor'], sharedDevice: false, mustChangePassword: false, workspaces: [] });
    const cookie = setCookie(response)!;
    // Secure is off in the tests, as in the local stack (SESSION_COOKIE_SECURE).
    expect(cookie).toMatch(/^shearpath_session=[A-Za-z0-9_-]{43}; Max-Age=43200; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Lax$/);
    const token = cookie.slice('shearpath_session='.length, cookie.indexOf(';'));
    // Only the token's hash is stored, in the visitor's workspace, for a personal device.
    const stored = await psql(db, `SELECT encode(token_hash, 'hex'), workspace_id, user_id IS NULL, shared_device FROM auth.session WHERE token_hash = decode('${sha256(token)}', 'hex')`);
    expect(stored.trim()).toBe(`${sha256(token)}|${response.body.workspaceId}|t|f`);
  });

  it('keeps a live session: the same workspace and no new cookie', async () => {
    const { agent, workspaceId } = await visitor();
    const again = await agent.get('/api/v1/session').expect(200);
    expect(again.body).toMatchObject({ workspaceId, account: null });
    expect(setCookie(again)).toBeUndefined();
  });

  it('refuses a request with no session as problem details', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/inventory/lots').expect(400);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.body).toMatchObject({ status: 400, code: 'workspace-required', type: '/problems/workspace-required' });
  });

  it('ignores a workspace header and the old workspace cookie: only the session counts', async () => {
    const { workspaceId } = await visitor();
    await request(app.getHttpServer()).get('/api/v1/inventory/lots').set('x-workspace-id', workspaceId).expect(400);
    await request(app.getHttpServer()).get('/api/v1/inventory/lots').set('Cookie', `shearpath_workspace=${workspaceId}`).expect(400);
  });

  it('gives a visitor with the old workspace cookie a session silently, and clears that cookie', async () => {
    const { workspaceId } = await visitor();
    const response = await request(app.getHttpServer()).get('/api/v1/session').set('Cookie', `shearpath_workspace=${workspaceId}`).expect(200);
    expect(setCookie(response)).toBeDefined();
    expect(setCookie(response, 'shearpath_workspace')).toMatch(/^shearpath_workspace=; Path=\/; Expires=Thu, 01 Jan 1970/);
  });

  it.each([
    ['forged', 'A'.repeat(43)],
    ['malformed', 'not%20a%20token'],
  ])('refuses a %s cookie, and GET /session replaces it silently', async (_, value) => {
    const forged = `shearpath_session=${value}`;
    await request(app.getHttpServer()).get('/api/v1/inventory/lots').set('Cookie', forged).expect(400);
    const replaced = await request(app.getHttpServer()).get('/api/v1/session').set('Cookie', forged).expect(200);
    expect(setCookie(replaced)).toMatch(/^shearpath_session=[A-Za-z0-9_-]{43};/);
  });

  it.each([
    ['expired', "created_at = now() - interval '12 hours 1 second'"],
    ['revoked', 'revoked_at = now()'],
  ])('refuses an %s session, and GET /session replaces it silently', async (_, change) => {
    const { agent, workspaceId, token: old } = await visitor();
    await psql(db, `UPDATE auth.session SET ${change} WHERE token_hash = decode('${sha256(old)}', 'hex')`);
    expect((await agent.get('/api/v1/inventory/lots').expect(400)).body.code).toBe('workspace-required');
    const replaced = await agent.get('/api/v1/session').expect(200);
    expect(replaced.body).toMatchObject({ workspaceId });
    expect(tokenOf(replaced)).not.toBe(old);
    await agent.get('/api/v1/inventory/lots').expect(200);
  });

  it('marks a session used at most once a minute', async () => {
    const { agent, token } = await visitor();
    const hash = sha256(token);
    const lastUsed = () => psql(db, `SELECT last_used_at FROM auth.session WHERE token_hash = decode('${hash}', 'hex')`);
    await psql(db, `UPDATE auth.session SET last_used_at = now() - interval '30 seconds' WHERE token_hash = decode('${hash}', 'hex')`);
    const recent = await lastUsed();
    await agent.get('/api/v1/inventory/lots').expect(200);
    expect(await lastUsed()).toBe(recent);
    await psql(db, `UPDATE auth.session SET last_used_at = now() - interval '2 minutes' WHERE token_hash = decode('${hash}', 'hex')`);
    const stale = await lastUsed();
    await agent.get('/api/v1/inventory/lots').expect(200);
    expect(await lastUsed()).not.toBe(stale);
  });
});

describe("state-changing requests from another site's page", () => {
  it("refuses a command whose Origin is not the app's own: 403 cross-origin", async () => {
    const { agent, at } = await visitor();
    // As behind the proxy, which forwards the browser's Host.
    // A body the schema refuses, so the request that gets past the origin check records nothing in
    // the demo workspace the other tests share.
    const send = (origin: string) =>
      agent.post('/api/v1/inventory/lots').set('Host', 'shearpath.test').set('Origin', origin).set('Idempotency-Key', `origin-${origin}`).send({ ...intake(at('rack-a1')), sheets: 0 });
    expect((await send('http://other.example').expect(403)).body).toMatchObject({ status: 403, code: 'cross-origin' });
    expect((await send('http://shearpath.test.other.example').expect(403)).body.code).toBe('cross-origin');
    expect((await send('null').expect(403)).body.code).toBe('cross-origin');
    expect((await send('http://shearpath.test').expect(400)).body.code).toBe('validation-failed');
  });

  it('lets reads through whatever their Origin', async () => {
    const { agent } = await visitor();
    await agent.get('/api/v1/inventory/lots').set('Origin', 'http://other.example').expect(200);
  });
});

describe('the acting role (ADR 0022, #176 role table)', () => {
  const lots = (agent: Awaited<ReturnType<typeof visitor>>['agent'], role?: string) => {
    const sent = agent.get('/api/v1/inventory/lots');
    return role === undefined ? sent.unset('Acting-Role') : sent.set('Acting-Role', role);
  };

  it('refuses a request that names no role, or no known role: 403 role-required', async () => {
    const { agent } = await visitor();
    expect((await lots(agent).expect(403)).body).toMatchObject({ status: 403, code: 'role-required', type: '/problems/role-required' });
    expect((await lots(agent, 'foreman').expect(403)).body.code).toBe('role-required');
    expect((await lots(agent, 'Planner').expect(403)).body.code).toBe('role-required');
  });

  it("refuses a role the session doesn't hold: a demo session holds the four business roles, not the administrator", async () => {
    const { agent } = await visitor();
    for (const role of ['planner', 'warehouse', 'operator', 'supervisor']) await lots(agent, role).expect(200);
    expect((await lots(agent, 'administrator').expect(403)).body.code).toBe('role-not-held');
  });

  it("refuses every role to a session that holds none: a signed-in account's with no membership in the workspace", async () => {
    const { workspaceId } = await visitor();
    const userId = (await createAccount(authPool, { username: `nobody-${randomUUID().slice(0, 8)}`, displayName: 'No Roles', password: 'correct horse battery', mustChangePassword: false })).accountId;
    const token = await openSession(authPool, { workspaceId: WorkspaceId.parse(workspaceId), sharedDevice: false, userId });
    const response = await request(app.getHttpServer()).get('/api/v1/inventory/lots').set('Cookie', `shearpath_session=${token}`).set('Acting-Role', 'planner').expect(403);
    expect(response.body.code).toBe('role-not-held');
  });

  it("refuses a role the endpoint doesn't allow: 403 role-not-allowed, with nothing recorded", async () => {
    const { agent, at } = await visitor();
    const intakeAs = (role: string, key: string) =>
      agent.post('/api/v1/inventory/lots').set('Acting-Role', role).set('Idempotency-Key', key).send(intake(at('rack-a1')));
    for (const role of ['planner', 'operator', 'supervisor']) {
      const refused = await intakeAs(role, `intake-as-${role}`).expect(403);
      expect(refused.body).toMatchObject({ code: 'role-not-allowed', detail: `the ${role} may not do this; only warehouse` });
    }
    expect(await psql(db, "SELECT count(*) FROM platform.idempotency_key WHERE key LIKE 'intake-as-%'")).toMatch(/^0/);
    const imported = await agent.post('/api/v1/ordering/imports').set('Acting-Role', 'warehouse').set('Idempotency-Key', 'import-as-warehouse').send({ sourceSystem: 'fictional-erp', orders: [] });
    expect(imported.status).toBe(403);
    // The supervisor reads everything and changes nothing: not even a claim.
    const claimed = await agent.post(`/api/v1/coordination/tasks/${randomUUID()}/claim`).set('Acting-Role', 'supervisor').set('Idempotency-Key', 'claim-as-supervisor');
    expect(claimed.body.code).toBe('role-not-allowed');
  });

  it("gives a role only its own inbox", async () => {
    const { agent } = await visitor();
    await agent.get('/api/v1/coordination/inbox').set('Acting-Role', 'planner').query({ role: 'planner' }).expect(200);
    const other = await agent.get('/api/v1/coordination/inbox').set('Acting-Role', 'planner').query({ role: 'operator' }).expect(403);
    expect(other.body).toMatchObject({ code: 'role-not-allowed', detail: "the planner may read only its own inbox, not the operator's" });
  });

  it('checks the session and workspace before the role, so a visitor is still sent to rejoin', async () => {
    const { agent } = await visitor();
    await request(app.getHttpServer()).get('/api/v1/inventory/lots').set('Acting-Role', 'administrator').expect(400);
    const { workspaceId } = await visitor();
    await psql(db, `UPDATE platform.workspace SET retired_at = now() WHERE id = '${workspaceId}'`);
    expect((await lots(agent, 'administrator').expect(409)).body.code).toBe('workspace-retired');
    await seedDemoPlant(pool);
  });
});

describe('POST /inventory/lots: intake (demo step 1)', () => {
  it('records a lot once per Idempotency-Key, and answers a repeat with the same response', async () => {
    const { agent, at } = await visitor();
    const first = await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'intake-1').send(intake(at('rack-a1'))).expect(201);
    expect(first.body).toEqual({ lotId: expect.any(String) });
    const again = await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'intake-1').send(intake(at('rack-a1'))).expect(201);
    expect(again.body).toEqual(first.body);

    const lots = await agent.get('/api/v1/inventory/lots').expect(200);
    expect(lots.body).toEqual([
      expect.objectContaining({ id: first.body.lotId, onHand: 10, reserved: 0, free: 10, thicknessMm: 2 }),
    ]);
    const balances = await agent.get('/api/v1/ledger/balances').expect(200);
    expect(balances.body).toEqual([
      { itemId: lots.body[0].stockItemId, locationId: at('rack-a1'), unit: 'sheets', quantity: 10 },
    ]);
  });

  it('refuses the same key with a different command: 422', async () => {
    const { agent, at } = await visitor();
    await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'intake-2').send(intake(at('rack-a1'), 5)).expect(201);
    const reused = await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'intake-2').send(intake(at('rack-a1'), 6)).expect(422);
    expect(reused.body.code).toBe('idempotency-key-reused');
  });

  it('requires the Idempotency-Key', async () => {
    const { agent, at } = await visitor();
    const response = await agent.post('/api/v1/inventory/lots').send(intake(at('rack-a1'))).expect(400);
    expect(response.body.code).toBe('idempotency-key-required');
  });

  it('refuses a body that does not match its schema, naming each field', async () => {
    const { agent, at } = await visitor();
    const response = await agent
      .post('/api/v1/inventory/lots')
      .set('Idempotency-Key', 'intake-bad')
      .send({ ...intake(at('rack-a1')), sheets: 0, material: '' })
      .expect(400);
    expect(response.body.code).toBe('validation-failed');
    expect(response.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['material', 'sheets']);
  });

  it('returns a domain refusal as problem details, and the same refusal to a repeat', async () => {
    const { agent, at } = await visitor();
    const send = () =>
      agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'intake-station').send(intake(at('guillotine-in')));
    const refused = await send().expect(422);
    expect(refused.body).toMatchObject({ status: 422, code: 'not-a-warehouse' });
    expect((await send().expect(422)).body).toEqual(refused.body);
    expect(await psql(db, "SELECT count(*) FROM platform.idempotency_key WHERE key = 'intake-station'")).toMatch(/^1/);
  });
});

describe('a demo reset retires the workspace (ADR 0015)', () => {
  it('answers 409 workspace-retired, and GET /session joins the replacement', async () => {
    const { agent, workspaceId } = await visitor();
    await psql(db, `UPDATE platform.workspace SET retired_at = now() WHERE id = '${workspaceId}'`);

    const retired = await agent.get('/api/v1/inventory/lots').expect(409);
    expect(retired.body.code).toBe('workspace-retired');
    expect((await agent.get('/api/v1/session').expect(503)).body.code).toBe('no-demo-workspace');

    const { workspaceId: replacement } = await seedDemoPlant(pool);
    const rejoined = await agent.get('/api/v1/session').expect(200);
    expect(rejoined.body.workspaceId).toBe(replacement);
    await agent.get('/api/v1/inventory/lots').expect(200);
  });

  it("answers a signed-in session on the retired workspace with 401, and doesn't move it into the demo (#187's carry-over)", async () => {
    // A workspace of its own: retiring the demo's would leave the later tests without one.
    const workspaceId = await createWorkspace(pool, { name: 'Signed-in plant', fictional: false });
    const { accountId } = await createAccount(authPool, { username: `signed-${randomUUID().slice(0, 8)}`, displayName: 'Sig Ned', password: 'correct horse battery', mustChangePassword: false });
    await addMembership(authPool, { accountId, workspaceId: WorkspaceId.parse(workspaceId), roles: ['planner'] });
    const token = await openSession(authPool, { workspaceId: WorkspaceId.parse(workspaceId), sharedDevice: false, userId: accountId });
    await psql(db, `UPDATE platform.workspace SET retired_at = now() WHERE id = '${workspaceId}'`);
    const refused = await request(app.getHttpServer()).get('/api/v1/session').set('Cookie', `shearpath_session=${token}`).expect(401);
    expect(refused.body.code).toBe('session-required');
    expect(setCookie(refused)).toBeUndefined();
    expect(await psql(db, `SELECT workspace_id FROM auth.session WHERE token_hash = decode('${sha256(token)}', 'hex')`)).toBe(`${workspaceId}\n`);
  });
});

describe('demo step 4 over REST: issue and receipt (ADR 0003, architecture.md §4)', () => {
  it('issues 2 reserved sheets to the guillotine and receives them, moving the balances as the table says', async () => {
    const { agent, at, workspaceId } = await visitor();
    const { lotId } = (
      await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', 'step4-intake').send(intake(at('rack-a1'))).expect(201)
    ).body;
    // Planning reserves through Inventory's command (3c gives it a route); here the test calls it.
    const { reservationId } = await inUnitOfWork(pool, WorkspaceId.parse(workspaceId), (tx) =>
      reserve(tx, { lotId, sheets: 2, cuttingJobId: randomUUID() }),
    );
    const lot = (await agent.get('/api/v1/inventory/lots').expect(200)).body[0];
    const held = async () =>
      Object.fromEntries(
        ((await agent.get('/api/v1/ledger/balances').expect(200)).body as { locationId: string; quantity: number }[]).map((b) => [
          b.locationId,
          b.quantity,
        ]),
      );

    const { transferId } = (
      await agent
        .post('/api/v1/ledger/transfers')
        .set('Idempotency-Key', 'step4-transfer')
        .send({ itemId: lot.stockItemId, fromLocationId: at('rack-a1'), toLocationId: at('guillotine-in'), quantity: 2 })
        .expect(201)
    ).body;

    // Reserved raw stock leaves only through the issue, never the ledger's own dispatch.
    const direct = await agent.post(`/api/v1/ledger/transfers/${transferId}/dispatch`).set('Idempotency-Key', 'step4-direct').expect(409);
    expect(direct.body.code).toBe('issue-through-inventory');

    const issued = await agent
      .post(`/api/v1/inventory/reservations/${reservationId}/issue`)
      .set('Idempotency-Key', 'step4-issue')
      .send({ transferId })
      .expect(200);
    expect(issued.body).toEqual({ reservationId, transferId });
    expect((await agent.get(`/api/v1/inventory/reservations/${reservationId}`).expect(200)).body).toMatchObject({ state: 'issued', transferId, quantity: 2 });
    await agent.get(`/api/v1/inventory/reservations/${randomUUID()}`).expect(404);
    expect(await held()).toEqual({ [at('rack-a1')]: 8, [at('in-transit')]: 2 });
    expect((await agent.get('/api/v1/inventory/lots').expect(200)).body[0]).toMatchObject({ onHand: 8, reserved: 0, free: 8 });

    const receipt = () =>
      agent.post(`/api/v1/ledger/transfers/${transferId}/receive`).set('Idempotency-Key', 'step4-receive').send({ quantity: 2 });
    expect((await receipt().expect(200)).body).toEqual({ state: 'arrived', receivedQuantity: 2 });
    expect((await receipt().expect(200)).body).toEqual({ state: 'arrived', receivedQuantity: 2 }); // a resend changes nothing
    expect(await held()).toEqual({ [at('rack-a1')]: 8, [at('guillotine-in')]: 2 });

    const more = await agent
      .post(`/api/v1/ledger/transfers/${transferId}/receive`)
      .set('Idempotency-Key', 'step4-receive-again')
      .send({ quantity: 1 })
      .expect(422);
    expect(more.body.code).toBe('receipt-exceeds-transit');
    const [listed] = (await agent.get('/api/v1/ledger/transfers').expect(200)).body;
    expect(listed).toMatchObject({ id: transferId, state: 'arrived', quantity: 2, receivedQuantity: 2 });
  });

  it('answers a malformed transfer id with 400', async () => {
    const { agent } = await visitor();
    const response = await agent.post('/api/v1/ledger/transfers/not-a-uuid/dispatch').set('Idempotency-Key', 'bad-id').expect(400);
    expect(response.body.code).toBe('bad-request');
  });
});

describe('demo step 2 over REST: import and approve (Order Import, Order Approval)', () => {
  // The shared demo workspace outlives each test, so each test imports its own source orders.
  const orderRecord = (sourceOrderId: string) => ({
    sourceOrderId,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${sourceOrderId}-1`, material: 'aluminium', thickness: 2, width: 500, length: 500, unit: 'mm', quantity: 8, rotationAllowed: true }],
  });

  it('imports orders once per Idempotency-Key, with each record outcome, and lists them pending approval', async () => {
    const { agent } = await visitor();
    const id = `O-${randomUUID()}`;
    const body = { sourceSystem: 'fictional-erp', orders: [orderRecord(id), { ...orderRecord(`${id}-bad`), items: [] }] };
    const first = await agent.post('/api/v1/ordering/imports').set('Idempotency-Key', `import-${id}`).send(body).expect(201);
    expect(first.body).toEqual({
      importId: expect.any(String),
      records: [
        { position: 0, sourceOrderId: id, sourceRevision: '1', outcome: 'imported', orderId: expect.any(String), errors: [] },
        {
          position: 1,
          sourceOrderId: `${id}-bad`,
          sourceRevision: '1',
          outcome: 'rejected',
          errors: [{ path: 'items', code: 'no-valid-lines', message: 'the order has no valid lines' }],
        },
      ],
    });
    const again = await agent.post('/api/v1/ordering/imports').set('Idempotency-Key', `import-${id}`).send(body).expect(201);
    expect(again.body).toEqual(first.body);

    const status = await agent.get(`/api/v1/ordering/imports/${first.body.importId}`).expect(200);
    expect(status.body).toMatchObject({ importedCount: 1, duplicateCount: 0, rejectedCount: 1, transport: 'api' });
    expect(status.body.records[1]).toMatchObject({ outcome: 'rejected', payload: body.orders[1] });

    const orders = await agent.get('/api/v1/ordering/orders').expect(200);
    expect((orders.body as { sourceOrderId: string }[]).find((order) => order.sourceOrderId === id)).toMatchObject({
      status: 'pending_approval',
      items: [{ sourceLineId: `${id}-1`, widthMm: 500, quantity: 8 }],
    });
  });

  it('refuses a malformed import envelope as validation-failed, before any record is looked at', async () => {
    const { agent } = await visitor();
    const response = await agent.post('/api/v1/ordering/imports').set('Idempotency-Key', 'import-empty').send({ sourceSystem: 'fictional-erp', orders: [] }).expect(400);
    expect(response.body).toMatchObject({ code: 'validation-failed' });
  });

  it('approves a pending order, and refuses a second decision with order-not-pending', async () => {
    const { agent } = await visitor();
    const id = `O-${randomUUID()}`;
    const imported = await agent
      .post('/api/v1/ordering/imports')
      .set('Idempotency-Key', `import-${id}`)
      .send({ sourceSystem: 'fictional-erp', orders: [orderRecord(id)] })
      .expect(201);
    const orderId = imported.body.records[0].orderId as string;

    const approved = await agent
      .post(`/api/v1/ordering/orders/${orderId}/approve`)
      .set('Idempotency-Key', `approve-${id}`)
      .send({ note: 'confirmed by phone' })
      .expect(200);
    expect(approved.body).toEqual({ orderId, status: 'accepted' });

    const rejected = await agent.post(`/api/v1/ordering/orders/${orderId}/reject`).set('Idempotency-Key', `reject-${id}`).send({}).expect(409);
    expect(rejected.body).toMatchObject({ status: 409, code: 'order-not-pending' });
    await agent.post(`/api/v1/ordering/orders/${randomUUID()}/approve`).set('Idempotency-Key', `approve-missing-${id}`).send({}).expect(404);
  });
});

describe('demo step 3 over REST: cutting job, release and reservation (architecture.md §4)', () => {
  it('creates the job with the precomputed layout, releases it and reserves 2 of the lot sheets', async () => {
    const { agent, at } = await visitor();
    const id = randomUUID();
    const lot = await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', `step3-intake-${id}`).send(intake(at('rack-a1'))).expect(201);
    const lotId = lot.body.lotId as string;
    const item = (sourceOrderId: string, width: number, quantity: number) => ({
      sourceOrderId,
      sourceRevision: '1',
      customer: 'Fictional Fabrication Ltd',
      items: [{ sourceLineId: `${sourceOrderId}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
    });
    const imported = await agent
      .post('/api/v1/ordering/imports')
      .set('Idempotency-Key', `step3-import-${id}`)
      .send({ sourceSystem: 'fictional-erp', orders: [item(`O-101-${id}`, 500, 8), item(`O-102-${id}`, 300, 6)] })
      .expect(201);
    const orderIds = (imported.body.records as { orderId: string }[]).map((record) => record.orderId);
    const orders = (await agent.get('/api/v1/ordering/orders').expect(200)).body as { id: string; items: { orderItemId: string }[] }[];
    const [panels, blanks] = orderIds.map((orderId) => orders.find((order) => order.id === orderId)!.items[0]!.orderItemId);
    const [profile] = (await agent.get('/api/v1/planning/cutting-profiles').expect(200)).body as { id: string; stages: number }[];
    expect(profile).toMatchObject({ stages: 3, kerfMm: 0, edgeTrimMm: 0 });

    const job = { cuttingProfileRevisionId: profile!.id, lotId, items: [{ orderItemId: panels, route: 'cut-fold' }, { orderItemId: blanks, route: 'cut' }] };
    const pending = await agent.post('/api/v1/planning/cutting-jobs').set('Idempotency-Key', `step3-early-${id}`).send(job).expect(409);
    expect(pending.body).toMatchObject({ code: 'order-not-accepted' });
    for (const orderId of orderIds) {
      await agent.post(`/api/v1/ordering/orders/${orderId}/approve`).set('Idempotency-Key', `step3-approve-${orderId}`).send({}).expect(200);
    }

    const created = await agent.post('/api/v1/planning/cutting-jobs').set('Idempotency-Key', `step3-job-${id}`).send(job).expect(201);
    expect(created.body).toMatchObject({ candidates: [{ source: 'precomputed', sheets: 2 }], workOrders: [{ orderItemId: panels }, { orderItemId: blanks }] });
    const { cuttingJobId } = created.body as { cuttingJobId: string };
    const candidateId = created.body.candidates[0].candidateId as string;
    const listed = (await agent.get('/api/v1/planning/cutting-jobs').expect(200)).body as { id: string; status: string; lotId: string }[];
    expect(listed).toContainEqual(expect.objectContaining({ id: cuttingJobId, status: 'draft', lotId: job.lotId }));

    // A live re-solve is queued for a solver worker, never run here: 202, once per key.
    const solve = () => agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/solve`).set('Idempotency-Key', `step3-solve-${id}`).send({ mode: 'background' });
    const queued = await solve().expect(202);
    expect(queued.body).toEqual({
      cuttingJobId,
      solveJobId: expect.any(String),
      state: 'queued',
      settings: { mode: 'background', stopMethod: 'auto' },
    });
    expect((await solve().expect(202)).body).toEqual(queued.body);
    const twice = await agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/solve`).set('Idempotency-Key', `step3-solve-again-${id}`).send({}).expect(409);
    expect(twice.body.code).toBe('solve-in-progress');
    await agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/solve`).set('Idempotency-Key', `step3-solve-bad-${id}`).send({ timeLimitSeconds: 0 }).expect(400);
    await agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/solve`).set('Idempotency-Key', `step3-solve-bad-minimum-${id}`).send({ minimumSeconds: 3601 }).expect(400);
    await agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/solve`).set('Idempotency-Key', `step3-solve-bad-memory-${id}`).send({ memoryMb: 4096 }).expect(400);

    const released = await agent
      .post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/release`)
      .set('Idempotency-Key', `step3-release-${id}`)
      .send({ candidateId })
      .expect(200);
    expect(released.body).toEqual({ cuttingJobId, status: 'released', sheets: 2, reservation: { status: 'reserved', reservationId: expect.any(String) } });
    const again = await agent
      .post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/release`)
      .set('Idempotency-Key', `step3-release-${id}`)
      .send({ candidateId })
      .expect(200);
    expect(again.body).toEqual(released.body);

    // The retry endpoint needs no key: the job's own state makes a repeat harmless.
    const retried = await agent.post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/reserve`).expect(200);
    expect(retried.body).toEqual({ cuttingJobId, reservation: released.body.reservation });

    const lots = (await agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; free: number; reserved: number }[];
    expect(lots.find((found) => found.id === lotId)).toMatchObject({ free: 8, reserved: 2 });
    const detail = await agent.get(`/api/v1/planning/cutting-jobs/${cuttingJobId}`).expect(200);
    expect(detail.body).toMatchObject({
      status: 'released',
      releasedCandidateId: candidateId,
      reservation: released.body.reservation,
      workOrders: [{ orderItemId: panels, route: ['cut', 'fold'] }, { orderItemId: blanks, route: ['cut'] }],
      candidates: [{ id: candidateId, source: 'precomputed', sheets: 2, layout: { sheets: [{ waste: [] }, { waste: [{ xMm: 0, yMm: 1400, widthMm: 1000, lengthMm: 100 }] }] } }],
      solves: [{ id: queued.body.solveJobId, state: 'queued', attempts: 0, settings: queued.body.settings }],
    });
  });
});

describe('the demo seed', () => {
  it('gives a demo workspace seeded before Planning and stations its cutting profile and stations, once', async () => {
    const older = await scratch.migrated();
    const olderPool = await scratch.pool(older, 'shearpath_app');
    const workspaceId = await createWorkspace(olderPool, { name: 'Demo plant', fictional: true }, async (tx) => {
      for (const location of DEMO_LOCATIONS) await createLocation(tx, location);
    });
    for (let run = 0; run < 2; run++) expect(await seedDemoPlant(olderPool)).toEqual({ workspaceId, created: false });
    const profiles = await inUnitOfWork(olderPool, workspaceId, (tx) => listCuttingProfiles(tx));
    expect(profiles).toEqual([expect.objectContaining({ name: 'Demo: zero trim, zero kerf', stages: 3 })]);
    const stations = await inUnitOfWork(olderPool, workspaceId, (tx) => listStations(tx));
    const locations = await inUnitOfWork(olderPool, workspaceId, (tx) => listLocations(tx));
    const codeOf = (id: string) => locations.find((location) => location.id === id)!.code;
    expect(stations.map((s) => [s.code, codeOf(s.inputLocationId), codeOf(s.outputLocationId), s.operations])).toEqual([
      ['folding', 'folding-in', 'folding-out', ['fold']],
      ['guillotine', 'guillotine-in', 'guillotine-out', ['cut']],
    ]);
  });

  it('adds only the station that is missing, and keeps the one that is there', async () => {
    const older = await scratch.migrated();
    const olderPool = await scratch.pool(older, 'shearpath_app');
    const workspaceId = await createWorkspace(olderPool, { name: 'Demo plant', fictional: true }, async (tx) => {
      const at: Record<string, string> = {};
      for (const location of DEMO_LOCATIONS) at[location.code] = await createLocation(tx, location);
      await createStation(tx, {
        code: 'guillotine',
        name: 'Renamed guillotine',
        inputLocationId: at['guillotine-in']!,
        outputLocationId: at['guillotine-out']!,
        operations: ['cut'],
      });
    });
    const stations = () => inUnitOfWork(olderPool, workspaceId, (tx) => listStations(tx));
    const [guillotine] = await stations();
    for (let run = 0; run < 2; run++) await seedDemoPlant(olderPool);
    expect(await stations()).toEqual([expect.objectContaining({ code: 'folding', operations: ['fold'] }), guillotine]);
  });

  it('gives a new demo workspace both stations, listed over REST', async () => {
    const { agent, at } = await visitor();
    expect((await agent.get('/api/v1/production/stations').expect(200)).body).toEqual([
      { id: expect.any(String), code: 'folding', name: 'Folding', inputLocationId: at('folding-in'), outputLocationId: at('folding-out'), operations: ['fold'] },
      { id: expect.any(String), code: 'guillotine', name: 'Guillotine', inputLocationId: at('guillotine-in'), outputLocationId: at('guillotine-out'), operations: ['cut'] },
    ]);
  });
});

describe('demo steps 5 to 7 over REST: the cut, the fold, placing the parts and tracing them (architecture.md §4)', () => {
  it('cuts 2 sheets into 8 panels, 6 blanks and 1 strip once, folds the panels, places both orders and traces O-101 to its lot', async () => {
    const { agent, at, station } = await visitor();
    const id = randomUUID();
    const key = (step: string) => `step5-${step}-${id}`;
    const lot = (await agent.post('/api/v1/inventory/lots').set('Idempotency-Key', key('intake')).send(intake(at('rack-a1'))).expect(201)).body as {
      lotId: string;
    };
    const order = (sourceOrderId: string, width: number, quantity: number) => ({
      sourceOrderId,
      sourceRevision: '1',
      customer: 'Fictional Fabrication Ltd',
      items: [{ sourceLineId: `${sourceOrderId}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
    });
    const imported = await agent
      .post('/api/v1/ordering/imports')
      .set('Idempotency-Key', key('import'))
      .send({ sourceSystem: 'fictional-erp', orders: [order(`O-101-${id}`, 500, 8), order(`O-102-${id}`, 300, 6)] })
      .expect(201);
    const orderIds = (imported.body.records as { orderId: string }[]).map((record) => record.orderId);
    for (const orderId of orderIds) {
      await agent.post(`/api/v1/ordering/orders/${orderId}/approve`).set('Idempotency-Key', key(`approve-${orderId}`)).send({}).expect(200);
    }
    const orders = (await agent.get('/api/v1/ordering/orders').expect(200)).body as { id: string; items: { orderItemId: string }[] }[];
    const [panels, blanks] = orderIds.map((orderId) => orders.find((found) => found.id === orderId)!.items[0]!.orderItemId);
    const [profile] = (await agent.get('/api/v1/planning/cutting-profiles').expect(200)).body as { id: string }[];
    const job = await agent
      .post('/api/v1/planning/cutting-jobs')
      .set('Idempotency-Key', key('job'))
      .send({ cuttingProfileRevisionId: profile!.id, lotId: lot.lotId, items: [{ orderItemId: panels, route: 'cut-fold' }, { orderItemId: blanks, route: 'cut' }] })
      .expect(201);
    const { cuttingJobId } = job.body as { cuttingJobId: string };
    const released = await agent
      .post(`/api/v1/planning/cutting-jobs/${cuttingJobId}/release`)
      .set('Idempotency-Key', key('release'))
      .send({ candidateId: job.body.candidates[0].candidateId })
      .expect(200);
    const { stockItemId } = ((await agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; stockItemId: string }[]).find(
      (found) => found.id === lot.lotId,
    )!;
    const { transferId } = (
      await agent
        .post('/api/v1/ledger/transfers')
        .set('Idempotency-Key', key('transfer'))
        .send({ itemId: stockItemId, fromLocationId: at('rack-a1'), toLocationId: at('guillotine-in'), quantity: 2 })
        .expect(201)
    ).body as { transferId: string };
    await agent
      .post(`/api/v1/inventory/reservations/${released.body.reservation.reservationId}/issue`)
      .set('Idempotency-Key', key('issue'))
      .send({ transferId })
      .expect(200);
    await agent.post(`/api/v1/ledger/transfers/${transferId}/receive`).set('Idempotency-Key', key('receive')).send({ quantity: 2 }).expect(200);
    const workOrders = ((await agent.get(`/api/v1/planning/cutting-jobs/${cuttingJobId}`).expect(200)).body as { workOrders: { workOrderId: string }[] })
      .workOrders;

    const report = {
      operation: 'cut',
      cuttingJobId,
      stationId: station('guillotine'),
      scrapLocationId: at('scrap'),
      sheetsConsumed: 2,
      parts: [
        { workOrderId: workOrders[0]!.workOrderId, quantity: 8 },
        { workOrderId: workOrders[1]!.workOrderId, quantity: 6 },
      ],
      scrapStrips: 1,
    };
    const reportRefused = async (body: object, name: string, status: number) =>
      (await agent.post('/api/v1/production/reports').set('Idempotency-Key', key(name)).send(body).expect(status)).body.code as string;
    expect(await reportRefused({ ...report, stationId: randomUUID() }, 'unknown-station', 404)).toBe('station-not-found');
    expect(await reportRefused({ ...report, stationId: station('folding') }, 'cut-at-folding', 422)).toBe('operation-not-at-station');
    expect(await reportRefused({ ...report, stationId: undefined }, 'no-station', 400)).toBe('validation-failed');
    const short = { ...report, parts: [{ ...report.parts[0]!, quantity: 7 }, report.parts[1]!] };
    const refused = await agent.post('/api/v1/production/reports').set('Idempotency-Key', key('short')).send(short).expect(422);
    expect(refused.body).toMatchObject({ code: 'report-does-not-match-plan', detail: expect.stringContaining('7 parts reported, 8 planned') });

    const send = () => agent.post('/api/v1/production/reports').set('Idempotency-Key', key('report')).send(report);
    const reported = await send().expect(201);
    expect(reported.body).toMatchObject({
      partGroups: [
        { orderItemId: panels, pieces: 8 },
        { orderItemId: blanks, pieces: 6 },
      ],
      scrapStrips: 1,
    });
    expect((await send().expect(201)).body).toEqual(reported.body); // a resend changes nothing
    const again = await agent.post('/api/v1/production/reports').set('Idempotency-Key', key('again')).send(report).expect(409);
    expect(again.body.code).toBe('cutting-job-already-cut');

    const stock = (await agent.get('/api/v1/ledger/balances').expect(200)).body as { itemId: string; locationId: string; quantity: number }[];
    const of = (itemId: string) => stock.filter((balance) => balance.itemId === itemId).map((b) => [b.locationId, b.quantity]);
    const [panelGroup, blankGroup] = reported.body.partGroups as { stockItemId: string }[];
    expect(of(stockItemId)).toEqual([[at('rack-a1'), 8]]);
    expect(of(panelGroup!.stockItemId)).toEqual([[at('guillotine-out'), 8]]);
    expect(of(blankGroup!.stockItemId)).toEqual([[at('guillotine-out'), 6]]);
    const lots = (await agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; free: number }[];
    expect(lots.find((found) => found.id === lot.lotId)).toMatchObject({ free: 8 });

    // Demo step 6: panels to folding, folded, then both orders to finished goods.
    const move = async (itemId: string, from: string, to: string, quantity: number, name: string) => {
      const { transferId } = (
        await agent
          .post('/api/v1/ledger/transfers')
          .set('Idempotency-Key', key(`${name}-request`))
          .send({ itemId, fromLocationId: at(from), toLocationId: at(to), quantity })
          .expect(201)
      ).body as { transferId: string };
      await agent.post(`/api/v1/ledger/transfers/${transferId}/dispatch`).set('Idempotency-Key', key(`${name}-dispatch`)).expect(200);
      await agent.post(`/api/v1/ledger/transfers/${transferId}/receive`).set('Idempotency-Key', key(`${name}-receive`)).send({ quantity }).expect(200);
    };
    await move(panelGroup!.stockItemId, 'guillotine-out', 'folding-in', 8, 'to-folding');
    const fold = { operation: 'fold', partGroupId: reported.body.partGroups[0].partGroupId, stationId: station('folding'), quantity: 8 };
    const malformed = await agent.post('/api/v1/production/reports').set('Idempotency-Key', key('fold-bad')).send({ ...fold, quantity: 0 }).expect(400);
    expect(malformed.body.status).toBe(400);
    const notInRoute = { ...fold, partGroupId: reported.body.partGroups[1].partGroupId, quantity: 6 };
    expect((await agent.post('/api/v1/production/reports').set('Idempotency-Key', key('fold-blanks')).send(notInRoute).expect(409)).body.code).toBe(
      'fold-not-in-route',
    );
    const folded = await agent.post('/api/v1/production/reports').set('Idempotency-Key', key('fold')).send(fold).expect(201);
    expect(folded.body).toMatchObject({ partGroup: { orderItemId: panels, pieces: 8 } });
    await move(folded.body.partGroup.stockItemId, 'folding-out', 'finished-goods', 8, 'panels-out');
    await move(blankGroup!.stockItemId, 'guillotine-out', 'finished-goods', 6, 'blanks-out');

    const done = (await agent.get('/api/v1/ledger/balances').expect(200)).body as { itemId: string; locationId: string; quantity: number }[];
    const placed = (itemId: string) => done.filter((balance) => balance.itemId === itemId).map((b) => [b.locationId, b.quantity]);
    expect(placed(folded.body.partGroup.stockItemId)).toEqual([[at('finished-goods'), 8]]);
    expect(placed(blankGroup!.stockItemId)).toEqual([[at('finished-goods'), 6]]);
    expect(placed(panelGroup!.stockItemId)).toEqual([]);

    // Demo step 7: the manager traces O-101 back to the lot.
    await agent.get('/api/v1/production/lineage').expect(400);
    expect((await agent.get('/api/v1/production/lineage').query({ order: `O-999-${id}` }).expect(404)).body.code).toBe('order-not-found');
    const lineage = await agent.get('/api/v1/production/lineage').query({ order: `O-101-${id}` }).expect(200);
    expect(lineage.body.order).toMatchObject({ sourceOrderId: `O-101-${id}`, status: 'accepted' });
    expect(lineage.body.items[0].partGroups).toMatchObject([
      { state: 'cut', pieces: 8, locations: [] },
      { state: 'folded', pieces: 8, madeFrom: reported.body.partGroups[0].partGroupId, locations: [{ code: 'finished-goods', quantity: 8 }] },
    ]);
    expect(lineage.body.items[0].cuts).toMatchObject([{ cuttingJobId, sheetsConsumed: 2, lot: { lotId: lot.lotId, widthMm: 1000, lengthMm: 1500 } }]);
  });
});
