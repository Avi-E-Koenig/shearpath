import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// The spike runs PostgreSQL and dbmate in Docker Compose, so every tool call goes through it.
export const spikeRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const migrationsDir = `${spikeRoot}db/migrations/`;

const run = promisify(execFile);

async function compose(args: string[]): Promise<string> {
  try {
    const { stdout } = await run('docker', ['compose', ...args], { cwd: spikeRoot, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    throw new Error(`docker compose ${args.join(' ')} failed:\n${stdout ?? ''}${stderr ?? ''}`, { cause: error });
  }
}

/** Runs SQL in `database` as the superuser. */
export const psql = (database: string, sql: string) =>
  compose(['exec', '-T', 'postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'postgres', '-d', database, '-c', sql]);

export async function createScratchDatabase(prefix = 'scratch'): Promise<string> {
  const name = `${prefix}_${randomUUID().slice(0, 8)}`;
  await psql('postgres', `CREATE DATABASE ${name}`);
  return name;
}

export const dropDatabase = (name: string) => psql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

/** Runs dbmate against `database`; `dir` must lie under the spike's db/ folder, which the container mounts. */
export function dbmate(database: string, args: string[], dir = migrationsDir): Promise<string> {
  if (!dir.startsWith(`${spikeRoot}db/`)) throw new Error(`${dir} is not under db/, so the dbmate container can't see it`);
  return compose([
    'run', '--rm', '-T',
    '-e', `DATABASE_URL=postgres://postgres:postgres@postgres:5432/${database}?sslmode=disable`,
    'dbmate', '--no-dump-schema', '--migrations-dir', `/db/${dir.slice(`${spikeRoot}db/`.length)}`, ...args,
  ]);
}

/**
 * The schema with owners and grants, which dbmate's own dump leaves out.
 * Comments, session settings and pg_dump's per-run `\restrict` keys are dropped, so
 * two dumps of the same schema compare equal whatever pg_dump build made them.
 */
export async function dumpSchema(database: string, user = 'postgres'): Promise<string> {
  const dump = await compose(['exec', '-T', 'postgres', 'pg_dump', '--schema-only', '-U', user, '-d', database]);
  return `${dump
    .split('\n')
    .filter((line) => !/^(--|\\restrict|\\unrestrict|SET |SELECT pg_catalog\.set_config)/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}
