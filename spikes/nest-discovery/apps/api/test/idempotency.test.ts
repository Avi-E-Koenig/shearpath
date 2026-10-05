import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Problem } from '@spike/contracts';
import { reserve } from '@spike/inventory';
import { type CommandTarget, idempotent, IdempotencyKeyReused, inUnitOfWork, WorkspaceId } from '@spike/platform';
import { postReservation, reservedTotal, seedSheet, useApp, useRaceBarrier } from './harness.ts';

describe('Idempotency-Key on the reserve command', () => {
  const ctx = useApp();

  const post = (workspaceId: string, key: string | null, body: object) =>
    postReservation(ctx.app, { workspaceId, key }, body);

  async function countOf(table: 'inventory.reservation' | 'platform.outbox_event', workspaceId: string) {
    const [row] = await ctx.admin<{ n: number }[]>`
      select count(*)::int as n from ${ctx.admin(table)} where workspace_id = ${workspaceId}
    `;
    return row!.n;
  }

  it('reserves once and returns the same response to a repeat', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();

    const first = await post(workspaceId, key, { sheetId, quantity: 2 }).expect(201);
    const repeat = await post(workspaceId, key, { sheetId, quantity: 2 }).expect(201);

    expect(repeat.body).toEqual(first.body);
    expect(await countOf('inventory.reservation', workspaceId)).toBe(1);
    expect(await countOf('platform.outbox_event', workspaceId)).toBe(1);
  });

  it('hashes the parsed command, so key order and fields the schema drops make no difference', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();

    const first = await post(workspaceId, key, { sheetId, quantity: 1 }).expect(201);
    const repeat = await post(workspaceId, key, { quantity: 1, sheetId, note: 'ignored' }).expect(201);

    expect(repeat.body).toEqual(first.body);
    expect(await countOf('inventory.reservation', workspaceId)).toBe(1);
  });

  it('refuses a key reused with a different request', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();
    await post(workspaceId, key, { sheetId, quantity: 1 }).expect(201);

    const res = await post(workspaceId, key, { sheetId, quantity: 2 })
      .expect(422)
      .expect('content-type', /application\/problem\+json/);
    expect(Problem.parse(res.body).code).toBe('idempotency-key-reused');
    expect(await countOf('inventory.reservation', workspaceId)).toBe(1);
  });

  it('reserves once when two requests with the same key race', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => post(workspaceId, key, { sheetId, quantity: 1 })),
    );

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(responses.map((r) => r.body.id)).size).toBe(1);
    expect(await countOf('inventory.reservation', workspaceId)).toBe(1);
    expect(await countOf('platform.outbox_event', workspaceId)).toBe(1);
  });

  it('scopes keys to the workspace', async () => {
    const key = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    const sheetA = await seedSheet(ctx.admin, a, 'steel 2mm', 5);
    const sheetB = await seedSheet(ctx.admin, b, 'steel 2mm', 5);

    const resA = await post(a, key, { sheetId: sheetA, quantity: 1 }).expect(201);
    const resB = await post(b, key, { sheetId: sheetB, quantity: 1 }).expect(201);

    expect(resB.body.id).not.toBe(resA.body.id);
    expect(await countOf('inventory.reservation', b)).toBe(1);
    // A's key still replays A's response, untouched by B's.
    const replayA = await post(a, key, { sheetId: sheetA, quantity: 1 }).expect(201);
    expect(replayA.body).toEqual(resA.body);
    expect(await countOf('inventory.reservation', a)).toBe(1);
  });

  it('requires the key on a command', async () => {
    const res = await post(randomUUID(), null, { sheetId: randomUUID(), quantity: 1 }).expect(400);
    expect(Problem.parse(res.body).code).toBe('idempotency-key-required');
  });
});

describe('the idempotent unit of work, called directly', () => {
  const ctx = useApp();
  const barrier = useRaceBarrier(ctx);

  const target = (key: string, over: Partial<CommandTarget> = {}): CommandTarget => ({
    key,
    method: 'POST',
    route: '/api/v1/inventory/reservations',
    params: {},
    ...over,
  });

  async function countWhere(table: 'platform.idempotency_key' | 'platform.outbox_event', workspaceId: string) {
    const [row] = await ctx.admin<{ n: number }[]>`
      select count(*)::int as n from ${ctx.admin(table)} where workspace_id = ${workspaceId}
    `;
    return row!.n;
  }

  it('runs once when two first attempts with one key both find it absent', async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();
    let attempts = 0;
    const command = () =>
      inUnitOfWork(ctx.sql, workspaceId, (tx) => {
        attempts++;
        return idempotent(tx, target(key), { sheetId, quantity: 1 }, (c) => reserve(tx, c));
      });

    // Both first attempts read the key as absent and the free stock, then wait at their insert.
    const results = await barrier.race(workspaceId, 2, () => [command(), command()]);

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const [a, b] = results as PromiseFulfilledResult<{ id: string }>[];
    expect(b!.value).toEqual(a!.value);
    expect(attempts).toBeGreaterThanOrEqual(3); // one conflicted, retried, and found the stored response
    expect(await reservedTotal(ctx.admin, sheetId)).toBe(1);
    expect(await countWhere('platform.outbox_event', workspaceId)).toBe(1);
    expect(await countWhere('platform.idempotency_key', workspaceId)).toBe(1);
  });

  it.each([
    ['route params', { params: { id: 'b' } }],
    ['method', { method: 'PUT' }],
    ['route', { route: '/api/v1/inventory/other' }],
  ] as const)('refuses one key with the same command but a different %s', async (_, other) => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    const key = randomUUID();
    const command = { sheetId, quantity: 1 };
    const run = (t: CommandTarget) =>
      inUnitOfWork(ctx.sql, workspaceId, (tx) => idempotent(tx, t, command, (c) => reserve(tx, c)));

    await run(target(key, { params: { id: 'a' } }));
    await expect(run(target(key, { params: { id: 'a' }, ...other }))).rejects.toBeInstanceOf(IdempotencyKeyReused);
    expect(await reservedTotal(ctx.admin, sheetId)).toBe(1);
  });
});
