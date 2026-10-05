// The migration operations as commands (ADR 0019), wired up as root scripts in package.json.
import { writeFile } from 'node:fs/promises';
import { deployCheck, roundTrip, schemaCheck, schemaFile } from './checks.ts';
import { createScratchDatabase, dbmate, dropDatabase, dumpSchema, migrationsDir, spikeRoot } from './docker.ts';

/** Each environment is a database in the spike's cluster: dev → shearpath_dev. */
const databaseOf = (env: string | undefined) => {
  if (!env || !/^[a-z]+$/.test(env)) throw new Error('usage: <command> <env>, for example dev');
  return `shearpath_${env}`;
};

const commands: Record<string, (arg?: string) => Promise<string>> = {
  'round-trip': async (dir) => {
    const versions = await roundTrip(dir ? `${spikeRoot}${dir.replace(/\/?$/, '/')}` : migrationsDir);
    return `round trip passed: ${versions.join(', ')}`;
  },
  'schema-check': async (env) => {
    await schemaCheck(databaseOf(env));
    return `${databaseOf(env)} matches db/schema.sql`;
  },
  'deploy-check': async (env) => {
    await deployCheck(databaseOf(env));
    return `${databaseOf(env)}: every required migration is applied and the schema matches; ready to deploy`;
  },
  'dump-schema': async () => {
    const db = await createScratchDatabase('snapshot');
    try {
      await dbmate(db, ['up']);
      await writeFile(schemaFile, await dumpSchema(db));
    } finally {
      await dropDatabase(db);
    }
    return 'wrote db/schema.sql from a database migrated from empty';
  },
};

const [command, arg] = process.argv.slice(2);
const run = command ? commands[command] : undefined;
if (!run) {
  console.error(`usage: cli.ts <${Object.keys(commands).join('|')}> [arg]`);
  process.exit(2);
}
try {
  console.log(await run(arg));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
