// The migration safeguards as commands (ADR 0019), wired up as root scripts in package.json.
import { deployCheck, reverseMigration, roundTrip, schemaCheck, snapshot } from './checks.ts';
import { redact } from './docker.ts';
import { databaseOf } from './paths.ts';

const commands: Record<string, (arg?: string, arg2?: string) => Promise<string>> = {
  'round-trip': async () => `round trip passed: ${(await roundTrip()).join(', ')}`,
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
  // Runbook step 4: reverse one migration that `dbmate rollback` can't reach, with its record.
  reverse: async (env, version) => {
    const database = databaseOf(env);
    if (!version) throw new Error('usage: reverse <env> <version>');
    await reverseMigration(database, version);
    return `${database}: reversed ${version} and removed it from schema_migrations`;
  },
  snapshot: async () => {
    await snapshot();
    return 'wrote db/schema.sql and db/required-migrations.txt from a database migrated from empty';
  },
};

const [command, arg, arg2] = process.argv.slice(2);
const run = command ? commands[command] : undefined;
if (!run) {
  console.error(`usage: cli.ts <${Object.keys(commands).join('|')}> [env] [version]`);
  process.exit(2);
}
try {
  console.log(await run(arg, arg2));
} catch (error) {
  console.error(redact((error as Error).message));
  process.exit(1);
}
