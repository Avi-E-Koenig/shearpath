// The package boundaries from ADR 0016 and architecture.md §2, as one ESLint rule.
//
// - A package is reached only through its published API, `@shearpath/<name>`: no deep imports
//   (`@shearpath/<name>/src/...`) and no relative paths that leave the importing package.
// - Packages never import apps.
// - The shared kernel (contracts, platform, stock-ledger) depends on no context, and
//   solver-adapter on nothing but contracts. Every other directory in packages/ is a context,
//   so a new context gets these rules without editing this file.
// - A context may depend on any other package's published API: the kernel, solver-adapter and
//   the other contexts.
// - web and web-next may depend only on the client-side packages (web is gone since the cutover,
//   #216, but keeps its rule in case web-next is renamed back to it).
// - `@shearpath/db`, the migration tooling and database test harness, is for tests only: any
//   package's test/ folder may import it, and nothing else may.
import path from 'node:path';

const SCOPE = '@shearpath/';
const APPS = new Set(['api', 'solver-worker', 'web', 'web-next']);

/** What each non-context package may import from the workspace. */
const LIMITED = {
  contracts: [],
  platform: ['contracts'],
  'stock-ledger': ['contracts', 'platform'],
  'solver-adapter': ['contracts'],
};
const WEB = ['contracts', 'api-client', 'live-client'];
/** Workspace packages only a package's tests may import. */
const TEST_ONLY = new Set(['db']);

/** `{ kind, name, root }` for the workspace package holding `file`, or null outside one. */
function owner(file, cwd) {
  const relative = path.relative(cwd, file).split(path.sep);
  const [kind, name] = relative;
  if ((kind !== 'packages' && kind !== 'apps') || !name || relative.length < 3) return null;
  return { kind, name, root: path.join(cwd, kind, name) };
}

/** Workspace names `from` may import, or null for any package (never an app, checked separately). */
function allowedFor(from) {
  if (from.kind === 'apps') return from.name === 'web' || from.name === 'web-next' ? WEB : null;
  return LIMITED[from.name] ?? null;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Keep imports inside the package boundaries of ADR 0016' },
    schema: [],
    messages: {
      relative: 'Import another package through its published API (`{{target}}`), not a relative path (ADR 0016).',
      deep: 'Import `{{target}}`, its published API, not its internals (ADR 0016).',
      app: 'Packages never import apps (ADR 0016).',
      forbidden: '`{{from}}` may not depend on `{{target}}` (architecture.md §2).',
      testOnly: '`{{target}}` is the database test harness: only files under a package\'s test/ folder may import it.',
    },
  },
  create(context) {
    const from = owner(context.filename, context.cwd);
    if (!from) return {};
    const allowed = allowedFor(from);
    const inTests = path.relative(from.root, context.filename).split(path.sep)[0] === 'test';

    function check(node, source) {
      if (typeof source !== 'string') return;

      if (source.startsWith('.')) {
        const resolved = path.resolve(path.dirname(context.filename), source);
        if (resolved !== from.root && !resolved.startsWith(from.root + path.sep)) {
          const target = owner(resolved, context.cwd);
          context.report({ node, messageId: 'relative', data: { target: target ? SCOPE + target.name : 'its package' } });
        }
        return;
      }

      if (!source.startsWith(SCOPE)) return;
      const [name, ...rest] = source.slice(SCOPE.length).split('/');
      const target = SCOPE + name;
      if (rest.length > 0) context.report({ node, messageId: 'deep', data: { target } });
      if (from.kind === 'packages' && APPS.has(name)) {
        context.report({ node, messageId: 'app' });
        return;
      }
      if (TEST_ONLY.has(name)) {
        if (!inTests) context.report({ node, messageId: 'testOnly', data: { target } });
        return;
      }
      if (name === from.name || allowed === null || allowed.includes(name)) return;
      context.report({ node, messageId: 'forbidden', data: { from: SCOPE + from.name, target } });
    }

    return {
      ImportDeclaration: (node) => check(node.source, node.source.value),
      ExportNamedDeclaration: (node) => node.source && check(node.source, node.source.value),
      ExportAllDeclaration: (node) => check(node.source, node.source.value),
      ImportExpression: (node) => node.source.type === 'Literal' && check(node.source, node.source.value),
    };
  },
};

export default { rules: { 'package-boundaries': rule } };
