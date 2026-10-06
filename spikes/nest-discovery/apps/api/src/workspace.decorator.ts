import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { WorkspaceId } from '@spike/platform';

export class WorkspaceRequired extends Error {
  constructor() {
    super('x-workspace-id must be a workspace uuid');
  }
}

/** Resolves the request's workspace once. The spike reads a header; the skeleton uses a cookie. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const parsed = WorkspaceId.safeParse(ctx.switchToHttp().getRequest().headers['x-workspace-id']);
  if (!parsed.success) throw new WorkspaceRequired();
  return parsed.data;
});
