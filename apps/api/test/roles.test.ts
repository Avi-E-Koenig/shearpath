import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { openApiFile } from './openapi.ts';

// #176's role table (Implementation Decisions → Roles), as the user approved it, against every
// endpoint the api serves: each one's Acting-Role header lists exactly these roles. A new endpoint
// fails here until it is added, so none is open by omission.
const ANY = ['planner', 'warehouse', 'operator', 'supervisor'];
const TABLE: Record<string, string[] | 'no role'> = {
  'GET /api/v1/health': 'no role',
  'GET /api/v1/session': 'no role',
  // Before a session holds any role.
  'POST /api/v1/session/sign-in': 'no role',
  'POST /api/v1/session/sign-out': 'no role',
  // The session's own: a temporary password's change, and picking or switching workspace.
  'POST /api/v1/session/password': 'no role',
  'POST /api/v1/session/workspace': 'no role',
  // Reads: any business role.
  'GET /api/v1/inventory/lots': ANY,
  'GET /api/v1/inventory/reservations/{id}': ANY,
  'GET /api/v1/ledger/locations': ANY,
  'GET /api/v1/ledger/balances': ANY,
  'GET /api/v1/ledger/transfers': ANY,
  'GET /api/v1/ordering/orders': ANY,
  'GET /api/v1/ordering/imports/{id}': ANY,
  'GET /api/v1/ordering/orders/{id}/timeline': ANY,
  'GET /api/v1/planning/cutting-profiles': ANY,
  'GET /api/v1/planning/cutting-jobs': ANY,
  'GET /api/v1/planning/cutting-jobs/{id}': ANY,
  'GET /api/v1/planning/work-order-revisions/proposal': ANY,
  'GET /api/v1/production/lineage': ANY,
  'GET /api/v1/production/stations': ANY,
  'GET /api/v1/production/surplus-groups': ANY,
  'GET /api/v1/coordination/tasks': ANY,
  // The inbox: any business role, and only its own (checked in the handler).
  'GET /api/v1/coordination/inbox': ANY,
  // Planner: imports, order and revision decisions, cutting jobs, work order revisions, surplus decisions.
  'POST /api/v1/ordering/imports': ['planner'],
  'POST /api/v1/ordering/orders/{id}/approve': ['planner'],
  'POST /api/v1/ordering/orders/{id}/reject': ['planner'],
  'POST /api/v1/ordering/orders/{id}/revisions/{revision}/approve': ['planner'],
  'POST /api/v1/ordering/orders/{id}/revisions/{revision}/reject': ['planner'],
  'POST /api/v1/planning/cutting-jobs': ['planner'],
  'POST /api/v1/planning/cutting-jobs/{id}/solve': ['planner'],
  'POST /api/v1/planning/cutting-jobs/{id}/release': ['planner'],
  'POST /api/v1/planning/cutting-jobs/{id}/reserve': ['planner'],
  'POST /api/v1/planning/work-order-revisions': ['planner'],
  'POST /api/v1/production/surplus-groups/{id}/decision': ['planner'],
  // Warehouse: intake, issuing reservations, creating and dispatching transfers.
  'POST /api/v1/inventory/lots': ['warehouse'],
  'POST /api/v1/inventory/reservations/{id}/issue': ['warehouse'],
  'POST /api/v1/ledger/transfers': ['warehouse'],
  'POST /api/v1/ledger/transfers/{id}/dispatch': ['warehouse'],
  // Warehouse or operator: the receiving side confirms a transfer.
  'POST /api/v1/ledger/transfers/{id}/receive': ['warehouse', 'operator'],
  // Operator: production reports and acknowledging changed instructions.
  'POST /api/v1/production/reports': ['operator'],
  'POST /api/v1/coordination/tasks/{id}/acknowledge': ['operator'],
  // Administrator only: their own workspace's members (#184).
  'GET /api/v1/admin/members': ['administrator'],
  'POST /api/v1/admin/members': ['administrator'],
  'POST /api/v1/admin/members/existing': ['administrator'],
  'PUT /api/v1/admin/members/{accountId}/roles': ['administrator'],
  'DELETE /api/v1/admin/members/{accountId}': ['administrator'],
  'POST /api/v1/admin/members/{accountId}/password-reset': ['administrator'],
  // Claiming: only in the task's own role (checked by Coordination); the supervisor only reads.
  'POST /api/v1/coordination/tasks/{id}/claim': ['planner', 'warehouse', 'operator'],
};

type Operation = { parameters?: { in: string; name: string; required?: boolean; schema?: { enum?: string[] } }[] };

describe("the role table (#176, ADR 0022)", () => {
  it('names exactly the roles each endpoint allows, for every endpoint', async () => {
    const document = JSON.parse(await readFile(openApiFile, 'utf8')) as { paths: Record<string, Record<string, Operation>> };
    const served: Record<string, string[] | 'no role'> = {};
    for (const [path, operations] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        const header = operation.parameters?.find((parameter) => parameter.in === 'header' && parameter.name === 'Acting-Role');
        if (header) expect(header.required, `${method} ${path}`).toBe(true);
        served[`${method.toUpperCase()} ${path}`] = header?.schema?.enum ?? 'no role';
      }
    }
    expect(served).toEqual(TABLE);
  });
});
