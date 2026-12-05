// Every request acts in the route's role (#208): the Acting-Role header follows actAs, except on the
// session's own endpoints; each POST carries its own Idempotency-Key.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { actAs, api } from './client';

const sent: Request[] = [];
const fetch = vi.fn(async (request: Request) => {
  sent.push(request);
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
});
const options = { baseUrl: 'http://shearpath.test', fetch };

afterEach(() => {
  sent.length = 0;
});

describe('the Acting-Role header', () => {
  it('follows the role the route acts in', async () => {
    actAs('warehouse');
    await api.GET('/api/v1/inventory/lots', options);
    actAs('administrator');
    await api.GET('/api/v1/admin/members', options);
    expect(sent.map((request) => request.headers.get('Acting-Role'))).toEqual(['warehouse', 'administrator']);
  });

  it('is the only parameter the route supplies: a call still needs the rest', async () => {
    actAs('planner');
    // @ts-expect-error a cutting job's id is still required
    await api.GET('/api/v1/planning/cutting-jobs/{id}', options);
    await api.GET('/api/v1/planning/cutting-jobs/{id}', { ...options, params: { path: { id: 'job-1' } } });
    expect(sent.at(-1)?.url).toBe('http://shearpath.test/api/v1/planning/cutting-jobs/job-1');
  });

  it('is left off the session’s own endpoints', async () => {
    actAs('planner');
    await api.GET('/api/v1/session', options);
    await api.POST('/api/v1/session/sign-out', options);
    await api.POST('/api/v1/session/workspace', { ...options, body: { workspaceId: '00000000-0000-4000-8000-000000000000' } });
    expect(sent.map((request) => request.headers.get('Acting-Role'))).toEqual([null, null, null]);
  });

  it('gives each POST a key of its own', async () => {
    await api.POST('/api/v1/session/sign-out', options);
    await api.POST('/api/v1/session/sign-out', options);
    const [first, second] = sent.map((request) => request.headers.get('Idempotency-Key'));
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });
});
