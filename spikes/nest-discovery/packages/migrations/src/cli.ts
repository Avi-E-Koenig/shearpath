// The migration operations as commands (ADR 0019), wired up as root scripts in package.json.
import { writeFile } from 'node:fs/promises';
import { deployCheck, reverseMigration, roundTrip, schemaCheck } from './checks.ts';
import { createScratchDatabase, dbmate, dropDatabase, dumpSchema, redact } from './docker.ts';
import { migrationsDir, requiredFile, schemaFile, spikeRoot } from './paths.ts';
import { requiredMigrations } from './required.ts';

/** Each environment is a database in the spike's cluster: dev → shearpath_dev. */
const databaseOf = (env: string | undefined) => {
  if (!env || !/^[a-z]+$/.test(env)) throw new Error('usage: <command> <env>, for example dev');
  return `shearpath_${env}`;
};

const commands: Record<string, (arg?: string, arg2?: string) => Promise<string>> = {
  'round-trip': async (dir) => {
    const versions = await roundTrip(dir ? `${spikeRoot}${dir.replace(/\/?$/, '/')}` : migrationsDir);
    return `round trip passed: ${versions.join(', ')}`;
  },
  'schema-check': async (env) => {
    const database = databaseOf(env);
    await schemaCheck(database);
    return `${database} matches db/schema.sql`;
  },
  'deploy-check': async (env) => {
    const database = databaseOf(env);
    await deployCheck(database);
    return `${database}: every required migration is applied and the schema matches; ready to deploy`;
  },
  // RUNBOOK step 4: reverse one migration that `dbmate rollback` can't reach, with its record.
  reverse: async (env, version) => {
    const database = databaseOf(env);
    if (!version) throw new Error('usage: reverse <env> <version>');
    await reverseMigration(database, version);
    return `${database}: reversed ${version} and removed it from schema_migrations`;
  },
  // What a build records: the schema snapshot and the full set of migrations it requires.
  snapshot: async () => {
    const db = await createScratchDatabase('snapshot');
    try {
      await dbmate(db, ['up']);
      await writeFile(schemaFile, await dumpSchema(db));
    } finally {
      await dropDatabase(db);
    }
    await writeFile(requiredFile, `${(await requiredMigrations(migrationsDir)).join('\n')}\n`);
    return 'wrote db/schema.sql and db/required-migrations.txt from a database migrated from empty';
  },
};

const [command, arg, arg2] = process.argv.slice(2);
const run = command ? commands[command] : undefined;
if (!run) {
  console.error(`usage: cli.ts <${Object.keys(commands).join('|')}> [arg]`);
  process.exit(2);
}
try {
  console.log(await run(arg, arg2));
} catch (error) {
  console.error(redact((error as Error).message));
  process.exit(1);
}
