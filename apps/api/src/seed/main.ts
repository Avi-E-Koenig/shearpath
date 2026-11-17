// `pnpm db:seed <env>`: the demo workspace and its plant, in the api image, as shearpath_app.
// Refused unless SEED_ALLOWED=true: staging and dev only, never prod (ADR 0014, ADR 0015).
import { loadDatabaseConfig, openDatabase } from '@shearpath/platform';
import { seedDemoPlant } from './demo-plant.ts';

if (process.env.SEED_ALLOWED !== 'true') {
  console.error('seeding is refused: SEED_ALLOWED is not true in this environment');
  process.exit(1);
}
const db = await openDatabase(loadDatabaseConfig());
try {
  const { workspaceId, created } = await seedDemoPlant(db);
  console.log(created ? `seeded the demo workspace ${workspaceId}` : `the demo workspace ${workspaceId} already exists`);
} finally {
  await db.end();
}
