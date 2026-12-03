import type { INestApplication } from '@nestjs/common';
import { ACTING_ROLE_HEADER, type Role } from '@shearpath/contracts';
import request from 'supertest';

// A cookie jar that names, on each request, the role a person would act in there (#176's role
// table, ADR 0022): reads as the supervisor, who reads everything; each command as its own role.
// Claims and inboxes depend on the task or the inbox asked for, so those calls name their role.

const COMMANDS: [RegExp, Role][] = [
  [/^\/(inventory\/lots|inventory\/reservations\/[^/]+\/issue|ledger\/transfers(\/[^/]+\/(dispatch|receive))?)$/, 'warehouse'],
  [/^\/(ordering|planning)\//, 'planner'],
  [/^\/production\/surplus-groups\/[^/]+\/decision$/, 'planner'],
  [/^\/(production\/reports|coordination\/tasks\/[^/]+\/acknowledge)$/, 'operator'],
];

/** The role a request would act in, if the path alone says so. */
export function roleFor(method: 'get' | 'post', url: string): Role | undefined {
  const path = url.replace(/^\/api\/v1/, '').split('?')[0]!;
  if (path === '/session' || path === '/health') return undefined;
  if (method === 'get') return 'supervisor';
  return COMMANDS.find(([pattern]) => pattern.test(path))?.[1];
}

/** A supertest agent whose get and post name the acting role; `.set(ACTING_ROLE_HEADER, …)` overrides it. */
export function actingAgent(app: INestApplication) {
  const agent = request.agent(app.getHttpServer());
  return new Proxy(agent, {
    get(target, property, receiver) {
      if (property === 'get' || property === 'post') {
        return (url: string) => {
          const test = target[property](url);
          const role = roleFor(property, url);
          return role ? test.set(ACTING_ROLE_HEADER, role) : test;
        };
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}
