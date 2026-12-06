import { describe, expect, it } from 'vitest';
import { pathOf, resolveRoute, roleOf, viewRoles } from './roles';

const DEMO = ['planner', 'warehouse', 'operator', 'supervisor'] as const;

describe('resolveRoute', () => {
  it('acts in the route’s role when the session holds it', () => {
    expect(resolveRoute(['planner', 'supervisor'], 'supervisor')).toEqual({ act: 'supervisor' });
    expect(resolveRoute(['administrator', 'planner'], 'administrator')).toEqual({ act: 'administrator' });
  });

  it('sends a role the session doesn’t hold to the first held role’s view, in the switch’s order', () => {
    expect(resolveRoute(['supervisor', 'planner'], 'warehouse')).toEqual({ redirect: '/planner' });
    expect(resolveRoute(['operator'], 'administrator')).toEqual({ redirect: '/operator' });
  });

  it('sends / to the first held role’s view', () => {
    expect(resolveRoute(['supervisor'], undefined)).toEqual({ redirect: '/supervisor' });
  });

  it('gives a demo session its four business roles, never the administrator’s', () => {
    for (const role of DEMO) expect(resolveRoute(DEMO, role)).toEqual({ act: role });
    expect(resolveRoute(DEMO, 'administrator')).toEqual({ redirect: '/planner' });
    expect(resolveRoute(DEMO, undefined)).toEqual({ redirect: '/planner' });
  });

  it('keeps an administrator-only session on the Admin view', () => {
    expect(resolveRoute(['administrator'], 'administrator')).toEqual({ act: 'administrator' });
    expect(resolveRoute(['administrator'], 'planner')).toEqual({ redirect: '/admin' });
    expect(resolveRoute(['administrator'], undefined)).toEqual({ redirect: '/admin' });
  });

  it('has nowhere to go for a session with no role that has a view', () => {
    expect(resolveRoute([], 'planner')).toEqual({ none: true });
    expect(resolveRoute([], undefined)).toEqual({ none: true });
  });
});

describe('paths', () => {
  it('maps each role to its view and back', () => {
    expect(pathOf('administrator')).toBe('/admin');
    expect(roleOf('/admin')).toBe('administrator');
    expect(roleOf('/planner/')).toBe('planner');
    expect(roleOf('/')).toBeUndefined();
    expect(roleOf('/administrator')).toBeUndefined();
  });

  it('lists held roles in the switch’s order', () => {
    expect(viewRoles(['administrator', 'supervisor', 'planner'])).toEqual(['planner', 'supervisor', 'administrator']);
  });
});
