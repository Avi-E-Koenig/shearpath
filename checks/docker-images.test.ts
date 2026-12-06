import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pruneVirtualStore } from '../scripts/docker/prune-virtual-store.ts';

/**
 * The api and solver-worker images carry only their own dependency closure (#258): `pnpm fetch
 * --prod` fills the virtual store with every workspace's dependencies, so the build prunes it,
 * and the runtime stage copies the pruned repository without pnpm's caches.
 */

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('the service images', () => {
  for (const [file, app] of [
    ['apps/api/Dockerfile', 'apps/api'],
    ['apps/solver-worker/Dockerfile', 'apps/solver-worker'],
  ] as const) {
    it(`${file} prunes the virtual store to ${app} and ships no build stage`, () => {
      const dockerfile = read(file);
      expect(dockerfile).toContain(`RUN node scripts/docker/prune-virtual-store.ts /repo ${app}\n`);
      // The last stage starts after the prune and copies the repository from the build stage.
      const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
      expect(dockerfile.indexOf('prune-virtual-store')).toBeLessThan(dockerfile.lastIndexOf('\nFROM '));
      expect(runtime).toContain('COPY --from=build /repo /repo');
      expect(runtime).not.toMatch(/corepack|pnpm/);
    });
  }
});

describe('pruneVirtualStore', () => {
  let repo: string;
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  const dir = (path: string) => mkdirSync(join(repo, path), { recursive: true });
  const link = (from: string, to: string) => {
    dir(dirname(from));
    symlinkSync(relative(dirname(join(repo, from)), join(repo, to)), join(repo, from));
  };
  /** A .pnpm entry holding one package, as pnpm lays it out. */
  const entry = (name: string, pkg: string, deps: Record<string, string> = {}) => {
    dir(`node_modules/.pnpm/${name}/node_modules/${pkg}`);
    writeFileSync(join(repo, `node_modules/.pnpm/${name}/node_modules/${pkg}/index.js`), '');
    for (const [dep, depEntry] of Object.entries(deps)) link(`node_modules/.pnpm/${name}/node_modules/${dep}`, `node_modules/.pnpm/${depEntry}/node_modules/${dep}`);
  };

  it('keeps what the service reaches, through workspace packages and dependencies, and removes the rest', () => {
    repo = mkdtempSync(join(tmpdir(), 'prune-'));
    entry('express@5', 'express', { 'body-parser': 'body-parser@2' });
    entry('body-parser@2', 'body-parser');
    entry('pg@8', 'pg');
    entry('@scope+lib@1', '@scope/lib');
    entry('next@16', 'next', { react: 'react@19' });
    entry('react@19', 'react');
    writeFileSync(join(repo, 'node_modules/.pnpm/lock.yaml'), '');
    // The service links express and a workspace package; the workspace package links pg and a scoped package.
    link('apps/api/node_modules/express', 'node_modules/.pnpm/express@5/node_modules/express');
    link('apps/api/node_modules/@shearpath/platform', 'packages/platform');
    link('packages/platform/node_modules/pg', 'node_modules/.pnpm/pg@8/node_modules/pg');
    link('packages/platform/node_modules/@scope/lib', 'node_modules/.pnpm/@scope+lib@1/node_modules/@scope/lib');
    // Hoisted links, one to a kept entry and one to a removed one.
    link('node_modules/.pnpm/node_modules/body-parser', 'node_modules/.pnpm/body-parser@2/node_modules/body-parser');
    link('node_modules/.pnpm/node_modules/next', 'node_modules/.pnpm/next@16/node_modules/next');

    const { kept, removed } = pruneVirtualStore(repo, ['apps/api']);

    expect(kept).toEqual(['@scope+lib@1', 'body-parser@2', 'express@5', 'pg@8']);
    expect(removed).toEqual(['next@16', 'react@19']);
    expect(readdirSync(join(repo, 'node_modules/.pnpm')).sort()).toEqual(['@scope+lib@1', 'body-parser@2', 'express@5', 'lock.yaml', 'node_modules', 'pg@8']);
    expect(existsSync(join(repo, 'apps/api/node_modules/express/index.js'))).toBe(true);
    expect(lstatSync(join(repo, 'node_modules/.pnpm/node_modules/body-parser')).isSymbolicLink()).toBe(true);
    expect(existsSync(join(repo, 'node_modules/.pnpm/node_modules/next'))).toBe(false);
    expect(() => lstatSync(join(repo, 'node_modules/.pnpm/node_modules/next'))).toThrow();
  });
});
