// Workspace scoping, transactions with retry, idempotency, the outbox, logging and health.
// Its published API: other packages import only what this file exports (ADR 0016).
export { type HealthCheck, type HealthServer, startHealthServer } from './health.ts';
