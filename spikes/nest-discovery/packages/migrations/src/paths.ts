import { fileURLToPath } from 'node:url';

export const spikeRoot = fileURLToPath(new URL('../../../', import.meta.url));
/** The folder the dbmate container mounts as /db. */
export const dbRoot = `${spikeRoot}db/`;
export const migrationsDir = `${dbRoot}migrations/`;
export const schemaFile = `${dbRoot}schema.sql`;
/** The build's recorded set of required migrations, written with the schema snapshot. */
export const requiredFile = `${dbRoot}required-migrations.txt`;

/** A role's URL for one database, from the host. Passwords come from the environment. */
export function databaseUrl(database: string, role: 'shearpath_app' | 'shearpath_readonly'): string {
  const password = process.env[role === 'shearpath_app' ? 'APP_DB_PASSWORD' : 'READONLY_DB_PASSWORD'];
  const fallback = role === 'shearpath_app' ? 'app' : 'readonly'; // the spike's test cluster
  return `postgres://${role}:${password ?? fallback}@localhost:5418/${database}`;
}
