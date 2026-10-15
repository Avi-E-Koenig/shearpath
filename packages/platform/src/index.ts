// Workspace scoping, transactions with retry, idempotency, the outbox, logging and health.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  assertMigrated,
  connect,
  type DatabaseConfig,
  loadDatabaseConfig,
  MissingMigrations,
  missingMigrations,
  openDatabase,
  readRequiredMigrations,
  requiredMigrationsFile,
  type Sql,
} from './database.ts';
export { type HealthCheck, type HealthServer, startHealthServer } from './health.ts';
