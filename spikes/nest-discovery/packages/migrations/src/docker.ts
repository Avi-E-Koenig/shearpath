import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { dbRoot, migrationsDir, secret, spikeRoot } from './paths.ts';

// The spike runs PostgreSQL and dbmate in Docker Compose, so every tool call goes through it.

const run = promisify(execFile);

const SECRET_NAMES = ['POSTGRES_PASSWORD', 'APP_DB_PASSWORD', 'READONLY_DB_PASSWORD'] as const;

/**
 * Hides credentials before anything reaches a terminal or CI log: the password in any
 * `scheme://user:password@` URL, and every known secret's value wherever else it appears.
 */
export function redact(text: string): string {
  let out = text.replace(/(\/\/[^\s:/@]+:)[^\s@]+@/g, '$1***@');
  for (const name of SECRET_NAMES) {
    const value = process.env[name];
    if (value) out = out.replaceAll(value, '***');
  }
  return out;
}

async function compose(args: string[]): Promise<string> {
  try {
    const { stdout } = await run('docker', ['compose', ...args], { cwd: spikeRoot, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    // The child-process error carries the full command line, credentials included, so it is
    // not kept as a cause; the message keeps the redacted command and output.
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    // eslint-disable-next-line preserve-caught-error -- the caught error's `cmd` holds the password
    throw new Error(redact(`docker compose ${args.join(' ')} failed:\n${stdout ?? ''}${stderr ?? ''}`));
  }
}

/** Runs SQL in `database` as the superuser; `singleTransaction` wraps all of it in one transaction. */
export const psql = (database: string, sql: string, { singleTransaction = false } = {}) =>
  compose([
    'exec', '-T', 'postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt',
    ...(singleTransaction ? ['--single-transaction'] : []),
    '-U', 'postgres', '-d', database, '-c', sql,
  ]);

export async function createScratchDatabase(prefix = 'scratch'): Promise<string> {
  // Identifiers can't be bound parameters; the name is generated here, never user input.
  const name = `${prefix}_${randomUUID().slice(0, 8)}`;
  await psql('postgres', `CREATE DATABASE ${name}`);
  return name;
}

export const dropDatabase = (name: string) => psql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

/** Runs dbmate against `database`; `dir` must lie under db/, which the container mounts. */
export function dbmate(database: string, args: string[], dir = migrationsDir): Promise<string> {
  if (!dir.startsWith(dbRoot)) throw new Error(`${dir} is not under db/, so the dbmate container can't see it`);
  return compose([
    'run', '--rm', '--no-deps', '-T',
    '-e', `DATABASE_URL=postgres://postgres:${secret('POSTGRES_PASSWORD')}@postgres:5432/${database}?sslmode=disable`,
    'dbmate', '--migrations-dir', `/db/${dir.slice(dbRoot.length)}`, ...args,
  ]);
}

/** The schema with owners and grants, which dbmate's own dump leaves out. */
export async function dumpSchema(database: string, user = 'postgres'): Promise<string> {
  return normalizeDump(await compose(['exec', '-T', 'postgres', 'pg_dump', '--schema-only', '-U', user, '-d', database]));
}

const BOILERPLATE = /^(--|\\restrict|\\unrestrict|SET |SELECT pg_catalog\.set_config)/;
const DOLLAR_TAG = /\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/g;

/**
 * Drops pg_dump's comments, session settings and per-run `\restrict` keys, and collapses blank
 * lines, so two dumps of one schema compare equal whatever pg_dump build made them. Only outside
 * dollar-quoted bodies: inside a function, an unindented `SET ...` or a blank line is code, and
 * dropping it would hide a real change.
 */
export function normalizeDump(dump: string): string {
  const kept: string[] = [];
  let openTag: string | null = null;
  for (const line of dump.split('\n')) {
    const quoted = openTag !== null;
    if (!quoted && BOILERPLATE.test(line)) continue;
    if (!quoted && line.trim() === '' && kept.at(-1)?.trim() === '') continue;
    kept.push(line);
    // pg_dump quotes each body with one tag ($$, $_$, ...); a different tag inside it is text.
    for (const [tag] of line.matchAll(DOLLAR_TAG)) {
      if (openTag === null) openTag = tag;
      else if (tag === openTag) openTag = null;
    }
  }
  return `${kept.join('\n').trim()}\n`;
}
