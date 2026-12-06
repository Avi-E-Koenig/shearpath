// The worker brief (#229): brief.md filled in for one run. A pure fill, unit-tested in
// checks/agent-brief.test.ts; agent-run.sh calls the CLI:
//   node scripts/agents/brief.ts <values.json>   → the brief on stdout
// The template knows {{name}} for a value, {{#name}}…{{/name}} for a part shown when the value is
// set, and {{^name}}…{{/name}} for one shown when it isn't. An unknown or missing value is refused,
// so a brief never goes out with a hole in it.
import { readFileSync } from 'node:fs';
import { MAIN_STACK } from './slots.ts';

export type BriefValues = {
  worker: string;
  issue: number;
  title: string;
  parent?: number;
  slot: number;
  worktree: string;
  branch: string;
  proxyPort: number;
  nextPort: number;
  postgresPort: number;
  /** The runner's own checkout's scripts/agents, absolute. */
  tools: string;
  /** The runner's own checkout, absolute. */
  root: string;
  /** The main checkout (the user's), absolute: the worker must not touch it. */
  main: string;
  /** This run's directory, outside the repo. */
  run: string;
  reportTo: string;
  /** Whether the ticket is labelled `migration` (the runner then holds the lock). */
  migration?: boolean;
  /** The answer to an open question, on resume. */
  answer?: string;
  /** Extra instructions for this run. */
  extra?: string;
};

const OPTIONAL = new Set(['parent', 'migration', 'answer', 'extra']);
const set = (value: unknown) => value !== undefined && value !== null && value !== false && value !== '';

export function fillBrief(template: string, values: BriefValues): string {
  // The main stack's ports come from slots.ts, never from the run.
  const lookup: Record<string, unknown> = { ...values, mainPorts: MAIN_STACK.ports.join('/'), mainProxyPort: MAIN_STACK.ports[0] };
  const known = (name: string) => {
    if (!(name in lookup) && !OPTIONAL.has(name)) throw new Error(`brief: no value for {{${name}}}`);
  };
  // Sections first, innermost first: a section's body may hold values but no nested section of the same name.
  let text = template;
  const section = /\{\{([#^])(\w+)\}\}((?:(?!\{\{[#^]\2\}\})[\s\S])*?)\{\{\/\2\}\}/;
  for (let match = section.exec(text); match; match = section.exec(text)) {
    const [whole, kind, name, body] = match;
    known(name!);
    const show = kind === '#' ? set(lookup[name!]) : !set(lookup[name!]);
    text = text.slice(0, match.index) + (show ? body : '') + text.slice(match.index + whole.length);
  }
  // Stray braces are a template error; checked before any value goes in, since values (a title,
  // an answer, a Vue snippet) may hold braces of their own. The one replace pass never rescans them.
  if (/\{\{|\}\}/.test(text.replace(/\{\{\w+\}\}/g, ''))) throw new Error('brief: an unmatched {{ or }} is left in the template');
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    known(name);
    if (!set(lookup[name])) throw new Error(`brief: {{${name}}} is used outside a section but has no value`);
    return String(lookup[name]);
  });
}

if (import.meta.main) {
  try {
    const values = JSON.parse(readFileSync(process.argv[2] ?? '/dev/stdin', 'utf8')) as BriefValues;
    process.stdout.write(fillBrief(readFileSync(new URL('brief.md', import.meta.url), 'utf8'), values));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
