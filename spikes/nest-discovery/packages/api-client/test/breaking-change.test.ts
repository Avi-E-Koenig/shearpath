import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { generateTypes } from '../scripts/generate-types.ts';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const scratch = `${pkg}.break/`;

/** Generates the client types from `doc` beside a copy of test/usage.ts, then type-checks it. */
async function typecheckAgainst(doc: object): Promise<string> {
  await rm(scratch, { recursive: true, force: true });
  await mkdir(`${scratch}src`, { recursive: true });
  await writeFile(`${scratch}src/schema.ts`, await generateTypes(doc));
  await cp(`${pkg}src/index.ts`, `${scratch}src/index.ts`);
  await cp(`${pkg}test/usage.ts`, `${scratch}test/usage.ts`);
  await writeFile(`${scratch}tsconfig.json`, JSON.stringify({ extends: '../tsconfig.json', include: ['src', 'test'] }));
  try {
    await promisify(execFile)('pnpm', ['exec', 'tsc', '-p', scratch], { cwd: pkg });
    return '';
  } catch (error) {
    return (error as { stdout: string }).stdout;
  }
}

describe('the generated client', () => {
  afterAll(() => rm(scratch, { recursive: true, force: true }));

  it('matches the committed document (regenerate with `pnpm generate`)', async () => {
    const doc = JSON.parse(await readFile(`${pkg}openapi.json`, 'utf8'));
    expect(await readFile(`${pkg}src/schema.ts`, 'utf8')).toBe(await generateTypes(doc));
  });

  it('type-checks against the current document', async () => {
    const doc = JSON.parse(await readFile(`${pkg}openapi.json`, 'utf8'));
    expect(await typecheckAgainst(doc)).toBe('');
  });

  it('fails type checking when a schema change breaks it', async () => {
    const doc = JSON.parse(await readFile(`${pkg}openapi.json`, 'utf8'));
    const reservation = doc.components.schemas.Reservation_Output;
    reservation.properties.amount = reservation.properties.quantity;
    delete reservation.properties.quantity;
    reservation.required = reservation.required.map((k: string) => (k === 'quantity' ? 'amount' : k));

    expect(await typecheckAgainst(doc)).toMatch(/Property 'quantity' does not exist/);
  });
});
