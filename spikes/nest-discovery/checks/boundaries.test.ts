import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd: root });
const nestImport = "import { Injectable } from '@nestjs/common';\nexport const x = Injectable;\n";

async function ruleIds(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath: `${root}${filePath}` });
  return result!.messages.map((m) => m.ruleId);
}

describe('package boundaries (ADR 0017)', () => {
  it('fails lint when a package imports @nestjs/*', async () => {
    expect(await ruleIds(nestImport, 'packages/inventory/src/leak.ts')).toContain('no-restricted-imports');
  });

  it('allows @nestjs/* in apps', async () => {
    expect(await ruleIds(nestImport, 'apps/api/src/ok.ts')).not.toContain('no-restricted-imports');
  });
});

describe('Turborepo (ADR 0016)', () => {
  it('caps concurrency on every turbo run', async () => {
    const { scripts } = JSON.parse(await readFile(`${root}package.json`, 'utf8')) as {
      scripts: Record<string, string>;
    };
    const runs = Object.values(scripts).filter((s) => s.includes('turbo run'));
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) expect(run).toMatch(/--concurrency=\d+/);
  });
});
