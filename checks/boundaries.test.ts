import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd: root });

/** Lints `code` as if it lived at `filePath`, and returns the boundary findings' messages. */
async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(`${code}\nexport {};\n`, { filePath: `${root}${filePath}` });
  return result!.messages
    .filter((m) => m.ruleId === 'shearpath/package-boundaries' || m.ruleId === 'no-restricted-imports')
    .map((m) => `${m.ruleId}: ${m.message}`);
}

const imports = (source: string) => `import '${source}';`;

describe('context boundaries (ADR 0016, architecture.md §2)', () => {
  it('lets a context use the kernel and another context’s published API', async () => {
    for (const source of ['@shearpath/platform', '@shearpath/stock-ledger', '@shearpath/contracts', '@shearpath/inventory']) {
      expect(await lint('packages/planning/src/application/plan.ts', imports(source))).toEqual([]);
    }
  });

  it('refuses a deep import into another package', async () => {
    expect(await lint('packages/planning/src/plan.ts', imports('@shearpath/inventory/src/infrastructure/lots.ts'))).toEqual([
      'shearpath/package-boundaries: Import `@shearpath/inventory`, its published API, not its internals (ADR 0016).',
    ]);
  });

  it('refuses a relative path out of the package, but allows one inside it', async () => {
    expect(await lint('packages/planning/src/domain/plan.ts', imports('../../../inventory/src/index.ts'))).toEqual([
      'shearpath/package-boundaries: Import another package through its published API (`@shearpath/inventory`), not a relative path (ADR 0016).',
    ]);
    expect(await lint('packages/planning/src/domain/plan.ts', imports('../application/handlers.ts'))).toEqual([]);
  });

  it('checks re-exports and dynamic imports too', async () => {
    expect(await lint('packages/planning/src/index.ts', "export * from '@shearpath/inventory/src/x.ts';")).toHaveLength(1);
    expect(await lint('packages/planning/src/index.ts', "export { a } from '../../inventory/src/x.ts';")).toHaveLength(1);
    expect(await lint('packages/planning/src/index.ts', "await import('@shearpath/api');")).toHaveLength(1);
  });

  it('keeps the kernel independent of the contexts', async () => {
    expect(await lint('packages/stock-ledger/src/ledger.ts', imports('@shearpath/inventory'))).toEqual([
      'shearpath/package-boundaries: `@shearpath/stock-ledger` may not depend on `@shearpath/inventory` (architecture.md §2).',
    ]);
    expect(await lint('packages/platform/src/db.ts', imports('@shearpath/stock-ledger'))).toHaveLength(1);
    expect(await lint('packages/contracts/src/x.ts', imports('@shearpath/platform'))).toHaveLength(1);
    expect(await lint('packages/stock-ledger/src/ledger.ts', imports('@shearpath/platform'))).toEqual([]);
  });

  it('lets only tests import the database test harness, from any package', async () => {
    expect(await lint('packages/stock-ledger/test/ledger.test.ts', imports('@shearpath/db'))).toEqual([]);
    expect(await lint('packages/inventory/test/reserve.test.ts', imports('@shearpath/db'))).toEqual([]);
    expect(await lint('packages/inventory/src/application/reserve.ts', imports('@shearpath/db'))).toEqual([
      "shearpath/package-boundaries: `@shearpath/db` is the database test harness: only files under a package's test/ folder may import it.",
    ]);
    expect(await lint('apps/api/src/main.ts', imports('@shearpath/db'))).toHaveLength(1);
  });

  it('treats a new directory in packages/ as a context', async () => {
    expect(await lint('packages/quality/src/x.ts', imports('@shearpath/inventory'))).toEqual([]);
    expect(await lint('packages/stock-ledger/src/x.ts', imports('@shearpath/quality'))).toHaveLength(1);
  });

  it('keeps solver-adapter away from the database', async () => {
    expect(await lint('packages/solver-adapter/src/x.ts', imports('@shearpath/platform'))).toHaveLength(1);
    expect(await lint('packages/solver-adapter/src/x.ts', imports('postgres'))).toEqual([
      'no-restricted-imports: \'postgres\' import is restricted from being used. solver-adapter knows nothing about the database (architecture.md §2).',
    ]);
    expect(await lint('packages/planning/src/x.ts', imports('@shearpath/solver-adapter'))).toEqual([]);
  });

  it('never lets a package import an app', async () => {
    expect(await lint('packages/inventory/src/x.ts', imports('@shearpath/api'))).toEqual([
      'shearpath/package-boundaries: Packages never import apps (ADR 0016).',
    ]);
  });

  it('lets apps assemble any package, through its published API only', async () => {
    expect(await lint('apps/api/src/inventory.module.ts', imports('@shearpath/inventory'))).toEqual([]);
    expect(await lint('apps/api/src/inventory.module.ts', imports('@shearpath/inventory/src/x.ts'))).toHaveLength(1);
    // apps/web keeps web-next's rule, so a rename back to it after the cutover (#216) stays checked.
    expect(await lint('apps/web/src/app/page.tsx', imports('@shearpath/contracts'))).toEqual([]);
    expect(await lint('apps/web/src/app/page.tsx', imports('@shearpath/platform'))).toHaveLength(1);
    expect(await lint('apps/web-next/src/app/page.tsx', imports('@shearpath/contracts'))).toEqual([]);
    expect(await lint('apps/web-next/src/app/page.tsx', imports('@shearpath/platform'))).toHaveLength(1);
  });
});

describe('NestJS stays in apps (ADR 0017)', () => {
  const nest = imports('@nestjs/common');

  it('fails lint when a package imports @nestjs/*', async () => {
    expect(await lint('packages/inventory/src/leak.ts', nest)).toEqual([
      'no-restricted-imports: \'@nestjs/common\' import is restricted from being used by a pattern. Packages must not depend on NestJS (ADR 0017). Wire them in from apps/ instead.',
    ]);
    expect(await lint('packages/solver-adapter/src/leak.ts', nest)).toHaveLength(1);
  });

  it('allows @nestjs/* in apps', async () => {
    expect(await lint('apps/api/src/ok.ts', nest)).toEqual([]);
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
