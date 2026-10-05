import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Problem } from '@spike/contracts';
import { postReservation, seedSheet, useApp } from './harness.ts';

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
