import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import type { DatabaseConfig } from '@shearpath/platform';
import { dbRoot, type LoginRole, login, migrationsDir, repoRoot, SECRET_NAMES, secret } from './paths.ts';

// PostgreSQL and dbmate run in Docker Compose, so every tool call goes through it.

const run = promisify(execFile);

/**
 * Hides credentials before anything reaches a terminal or CI log: the password part of any
 * connection URL, and every known secret's value wherever else it appears.
 */
export function redact(text: string): string {
  let out = text.replace(/(\/\/[^\s:/@]+:)[^\s@]+@/g, '$1***@');
  for (const name of SECRET_NAMES) {
    const value = process.env[name];
    if (value) out = out.replaceAll(value, '***');
  }
  return out;
}

async function compose(args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  try {
    const { stdout } = await run('docker', ['compose', ...args], {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    // The child-process error can carry credentials, so it is not kept as a cause; the message
    // keeps the redacted command and output.
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    // eslint-disable-next-line preserve-caught-error -- the caught error may hold a password
    throw new Error(redact(`docker compose ${args.join(' ')} failed:\n${stdout ?? ''}${stderr ?? ''}`));
  }
}

/**
 * A service role's connection to one database, from the host, at the port Compose published for
 * this project's postgres, so the tools reach the same cluster as their `docker compose` calls.
 */
export async function databaseConfig(database: string, user: LoginRole): Promise<DatabaseConfig> {
  const published = (await compose(['port', 'postgres', '5432'])).trim();
  const port = Number(published.slice(published.lastIndexOf(':') + 1));
  if (!Number.isInteger(port) || port <= 0) throw new Error(`postgres has no published port: ${published}`);
  return { host: '127.0.0.1', port, database, ...login(user) };
}

const psqlArgs =(database: string) => ['exec', '-T', 'postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'postgres', '-d', database];

/**
 * Runs SQL in `database` as the superuser; `singleTransaction` wraps all of it in one transaction.
 * Migration SQL takes `SET LOCAL ROLE shearpath_migrator` first, as dbmate runs it as the migrator.
 */
export const psql = (database: string, sql: string, { singleTransaction = false } = {}) =>
  compose([...psqlArgs(database), ...(singleTransaction ? ['--single-transaction'] : []), '-c', sql]);

/**
 * A new database with the per-database bootstrap applied (ADR 0020), as an environment's would
 * have. Needs the cluster's roles: `scripts/db-bootstrap.sh` creates them.
 */
export async function createScratchDatabase(prefix = 'scratch'): Promise<string> {
  // Identifiers can't be bound parameters; the name is generated here, never user input.
  const name = `${prefix}_${randomUUID().slice(0, 8)}`;
  await psql('postgres', `CREATE DATABASE ${name}`);
  await compose([...psqlArgs(name), '-f', '/bootstrap/database.sql']);
  return name;
}

export const dropDatabase = (name: string) => psql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

/** Runs dbmate against `database` as shearpath_migrator; `dir` must lie under db/, which the container mounts. */
export function dbmate(database: string, args: string[], dir = migrationsDir): Promise<string> {
  if (!dir.startsWith(dbRoot)) throw new Error(`${dir} is not under db/, so the dbmate container can't see it`);
  // Passed through the environment, so the password stays off the command line.
  const url = `postgres://shearpath_migrator:${secret('MIGRATOR_DB_PASSWORD')}@postgres:5432/${database}?sslmode=disable`;
  return compose(
    ['--progress', 'quiet', 'run', '--rm', '--no-deps', '-T', '-e', 'DATABASE_URL', 'dbmate', '--migrations-dir', `/db/${dir.slice(dbRoot.length)}`, ...args],
    { DATABASE_URL: url },
  );
}

/** Labels withDbmate's containers with their owner, `host:pid`, so a later call can find orphans. */
export const DBMATE_SESSION_LABEL = 'shearpath.dbmate-session';
/** A withDbmate container exits this long after its last dbmate call ends, never during one. */
export const DBMATE_IDLE_SECONDS = 60;

const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Removes withDbmate containers whose owning process on this host is gone: the idle timeout ends
 * them anyway, this ends them now. Containers of live processes, or of other hosts, stay.
 */
export async function removeOrphanedDbmateContainers(): Promise<string[]> {
  const { stdout } = await run('docker', [
    'ps', '--all', '--filter', `label=${DBMATE_SESSION_LABEL}`, '--format', `{{.ID}} {{.Label "${DBMATE_SESSION_LABEL}"}}`,
  ]);
  const orphans = stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
    .filter(([, owner = '']) => {
      const [host, pid] = owner.split(':');
      return host === hostname() && !processAlive(Number(pid));
    })
    .map(([id]) => id!);
  if (orphans.length) await run('docker', ['rm', '--force', ...orphans]).catch(() => undefined);
  return orphans;
}

/**
 * Runs `work` with one dbmate container kept up for `database`, for callers that run dbmate many
 * times: each `docker compose run` starts a container (~0.5 s), an exec into a running one ~0.1 s
 * (#249). The returned function runs dbmate in it like `dbmate` above. The container holds the
 * migrator's DATABASE_URL, so it goes at the end; if this process dies first, it exits
 * DBMATE_IDLE_SECONDS after its last dbmate call, and the next withDbmate removes it at once.
 */
export async function withDbmate<T>(
  database: string,
  work: (dbmate: (args: string[], dir?: string) => Promise<string>) => Promise<T>,
  { idleSeconds = DBMATE_IDLE_SECONDS } = {},
): Promise<T> {
  await removeOrphanedDbmateContainers();
  const url = `postgres://shearpath_migrator:${secret('MIGRATOR_DB_PASSWORD')}@postgres:5432/${database}?sslmode=disable`;
  // /tmp/hb is touched around every dbmate call; the loop exits once it is older than the idle
  // limit and no dbmate is running, and --rm then removes the container.
  const watchdog = `touch /tmp/hb; while sleep 5; do pidof dbmate >/dev/null && continue; [ $(( $(date +%s) - $(stat -c %Y /tmp/hb) )) -lt ${idleSeconds} ] || exit 0; done`;
  const id = (
    await compose(
      [
        '--progress', 'quiet', 'run', '--detach', '--rm', '--no-deps', '-T', '-e', 'DATABASE_URL',
        '--label', `${DBMATE_SESSION_LABEL}=${hostname()}:${process.pid}`, '--entrypoint', 'sh', 'dbmate', '-c', watchdog,
      ],
      { DATABASE_URL: url },
    )
  ).trim();
  const exec = async (args: string[], dir = migrationsDir) => {
    if (!dir.startsWith(dbRoot)) throw new Error(`${dir} is not under db/, so the dbmate container can't see it`);
    const command = ['dbmate', '--migrations-dir', `/db/${dir.slice(dbRoot.length)}`, ...args];
    try {
      const { stdout } = await run(
        'docker',
        ['exec', id, 'sh', '-c', 'touch /tmp/hb; "$@"; status=$?; touch /tmp/hb; exit $status', 'sh', ...command],
        { maxBuffer: 16 * 1024 * 1024 },
      );
      return stdout;
    } catch (error) {
      const { stdout, stderr } = error as { stdout?: string; stderr?: string };
      if (/No such container|is not running/.test(stderr ?? '')) {
        // eslint-disable-next-line preserve-caught-error -- the caught error may hold a password
        throw new Error(
          `the dbmate container ${id} is gone (it exits ${idleSeconds} s after its last call, or was removed), so ${args.join(' ')} did not run:\n${redact(stderr ?? '')}`,
        );
      }
      // eslint-disable-next-line preserve-caught-error -- the caught error may hold a password
      throw new Error(redact(`dbmate ${args.join(' ')} failed:\n${stdout ?? ''}${stderr ?? ''}`));
    }
  };
  try {
    return await work(exec);
  } finally {
    await run('docker', ['rm', '--force', id]).catch(() => undefined);
  }
}

/** The schema with owners and grants, which dbmate's own dump leaves out (ADR 0019). */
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
