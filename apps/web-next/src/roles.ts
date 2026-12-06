// Route = acting role (#208): each view has its own URL, and the URL picks the role every request
// acts in. A pure rule, so the shell only follows its answer.
import type { Role } from './api/client';

/** The roles with a view, in the role switch's order: the business roles first, then the administrator's. */
export const VIEW_ROLES = ['planner', 'warehouse', 'operator', 'supervisor', 'administrator'] as const satisfies readonly Role[];

const PATHS: Record<Role, string> = {
  planner: '/planner',
  warehouse: '/warehouse',
  operator: '/operator',
  supervisor: '/supervisor',
  administrator: '/admin',
};

/** A role's view: `/<role>`, and `/admin` for the administrator. */
export const pathOf = (role: Role) => PATHS[role];

/** The role whose view `path` is, if it is one; a trailing slash is ignored. */
export function roleOf(path: string): Role | undefined {
  const normalized = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return VIEW_ROLES.find((role) => PATHS[role] === normalized);
}

/** The roles the session holds that have a view, in the switch's order. */
export const viewRoles = (held: readonly Role[]) => VIEW_ROLES.filter((role) => held.includes(role));

export type Resolution =
  /** Show the view, acting in its role. */
  | { act: Role }
  /** Go to this view instead. */
  | { redirect: string }
  /** The session holds no role with a view. */
  | { none: true };

/**
 * What a session holding `held` sees at a view's route (or `/`, `requested` undefined): the view, in
 * its role, when the session holds it; otherwise the first held role's view.
 */
export function resolveRoute(held: readonly Role[], requested: Role | undefined): Resolution {
  const roles = viewRoles(held);
  if (requested && roles.includes(requested)) return { act: requested };
  const first = roles[0];
  return first ? { redirect: pathOf(first) } : { none: true };
}
