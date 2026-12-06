// Solver instance building, certificate parsing and independent validation. Knows nothing about the database.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  type Certificate,
  CertificateFormatError,
  type CertificateNode,
  parseCertificate,
  SOLVER_UNITS_PER_MM,
} from './domain/certificate.ts';
export {
  type Layout,
  type LayoutInstance,
  type LayoutItem,
  type LayoutSheet,
  type LayoutValidation,
  type Placement,
  type Rectangle,
  validateLayout,
} from './domain/validate-layout.ts';
export { type CutAllowances, precomputedLayout } from './domain/precomputed.ts';
export { expectedSheets, inSolverUnits, solverInput, type SolverInstance } from './domain/solver-input.ts';
