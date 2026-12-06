// Prunes a pnpm virtual store to the packages one service reaches (#258). The api and solver-worker
// images run `pnpm fetch --prod` in a layer keyed on the lockfile alone, which fills
// node_modules/.pnpm with every workspace's production dependencies (Next.js, MUI, Playwright…);
// the filtered `pnpm install` that follows links only the service's own, and removes nothing.
// `pnpm deploy` would copy the workspace packages into node_modules, where swc-node doesn't compile
// TypeScript, so the images prune instead: every .pnpm entry that no link reaches from the given
// workspace packages goes, and so does every link left dangling.
//
//   node scripts/docker/prune-virtual-store.ts <repo root> <workspace package dir>…
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** The entries (package dirs, scoped ones as `@scope/name`) of a node_modules directory, dot-dirs left out. */
const modules = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith('.')) return [];
    if (name.startsWith('@')) return readdirSync(join(dir, name)).map((scoped) => join(name, scoped));
    return [name];
  });
};

/** Removes the .pnpm entries unreachable from `roots` (dirs relative to `repo`); returns both sets of entry names. */
export function pruneVirtualStore(repo: string, roots: string[]): { kept: string[]; removed: string[] } {
  const store = realpathSync(join(repo, 'node_modules', '.pnpm'));
  const kept = new Set<string>();
  const seen = new Set<string>();
  const queue = roots.map((root) => join(realpathSync(repo), root, 'node_modules'));
  while (queue.length) {
    const dir = queue.pop()!;
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const name of modules(dir)) {
      let target: string;
      try {
        target = realpathSync(join(dir, name));
      } catch {
        continue; // dangling
      }
      const inStore = relative(store, target);
      if (inStore.startsWith('..') || inStore === '') {
        queue.push(join(target, 'node_modules')); // a workspace package: follow its own links
        continue;
      }
      const entry = inStore.split(sep)[0]!;
      kept.add(entry);
      // An entry's dependencies are its siblings in .pnpm/<entry>/node_modules.
      queue.push(join(store, entry, 'node_modules'));
    }
  }
  const removed = readdirSync(store).filter((entry) => entry !== 'node_modules' && !entry.endsWith('.yaml') && !kept.has(entry));
  for (const entry of removed) rmSync(join(store, entry), { recursive: true, force: true });
  // Hoisted links (.pnpm/node_modules, the root's node_modules) to removed entries now dangle.
  for (const dir of [join(store, 'node_modules'), join(repo, 'node_modules')]) {
    for (const name of modules(dir)) {
      const link = join(dir, name);
      if (lstatSync(link).isSymbolicLink() && !existsSync(link)) rmSync(link);
    }
  }
  return { kept: [...kept].sort(), removed: removed.sort() };
}

if (import.meta.main) {
  const [repo, ...roots] = process.argv.slice(2);
  if (!repo || roots.length === 0) {
    console.error('usage: node scripts/docker/prune-virtual-store.ts <repo root> <workspace package dir>…');
    process.exit(2);
  }
  const { kept, removed } = pruneVirtualStore(repo, roots);
  console.log(`virtual store: kept ${kept.length} packages, removed ${removed.length}`);
}
