// The Coordination context: alerts (and, next, tasks) for the role that acts next.
// Its published API: other packages import only what this file exports (ADR 0016).
export { getInbox, raiseAlert } from './application/alerts.ts';
export { type Alert, type AlertKind, type NewAlert, type Role } from './infrastructure/coordination-sql.ts';
