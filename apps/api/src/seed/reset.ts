// `pnpm db:reset <env>`: the demo reset, in the api image, as shearpath_app (ADR 0015). Refused
// unless SEED_ALLOWED=true: staging and dev only, never prod (ADR 0014).
import { loadDatabaseConfig, openDatabase } from '@shearpath/platform';
import { resetDemo } from './demo-plant.ts';

if (process.env.SEED_ALLOWED !== 'true') {
  console.error('the demo reset is refused: SEED_ALLOWED is not true in this environment');
  process.exit(1);
}
const db = await openDatabase(loadDatabaseConfig());
try {
  const { workspaceId, retired, failed } = await resetDemo(db);
  console.log(`the demo is now workspace ${workspaceId}; retired: ${retired.length ? retired.join(', ') : 'none'}`);
  for (const { workspaceId: old, error } of failed) console.error(`could not retire ${old}; run the reset again:`, error);
  if (failed.length) process.exitCode = 1;
} finally {
  await db.end();
}
