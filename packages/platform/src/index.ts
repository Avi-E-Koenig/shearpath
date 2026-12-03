// Workspace scoping, transactions with retry, idempotency, the outbox, logging and health.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  assertMigrated,
  connect,
  type ConnectOptions,
  Database,
  type DatabaseConfig,
  loadDatabaseConfig,
  MissingMigrations,
  missingMigrations,
  openDatabase,
  type Queryable,
  readRequiredMigrations,
  requiredMigrationsFile,
  Transaction,
  TransactionClosed,
  type TransactionMode,
} from './database.ts';
export { json, sql, type SqlQuery } from './sql.ts';
export { type HealthCheck, type HealthServer, startHealthServer } from './health.ts';
export { type CommandTarget, idempotent, IdempotencyKeyReused, type Outcome } from './idempotency.ts';
export { type NewEvent, numberOutbox, OUTBOX_PUBLISHER_LOCK, type PublishResult, recordEvent } from './outbox.ts';
export {
  adapterBroadcast,
  deliverLive,
  type DeliveryOptions,
  LIVE_DELIVERY,
  LIVE_EVENT,
  liveRoom,
  NOTIFY_LIMIT_BYTES,
  readReplay,
  TooLargeToSend,
} from './live-delivery.ts';
export { DomainRefusal, refuse, type Refusal } from './refusal.ts';
export { Timestamp } from './rows.ts';
export { moveSession, openSession, resolveSession, type Session, type SessionLimits, SessionToken } from './sessions.ts';
export { inUnitOfWork, type RetryPolicy, SerializationRetriesExhausted } from './unit-of-work.ts';
export { readInWorkspace, scopeToWorkspace, WorkspaceId, type WorkspaceTx } from './workspace.ts';
export {
  activeDemoWorkspaces,
  createWorkspace,
  currentDemoWorkspace,
  retireWorkspace,
  workspaceStatus,
  type WorkspaceStatus,
} from './workspaces.ts';
