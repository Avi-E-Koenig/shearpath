import { BadRequestException, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { WorkspaceId } from '@spike/platform';

/** Resolves the request's workspace once. The spike reads a header; the skeleton uses a cookie. */
export const Workspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceId => {
  const header = ctx.switchToHttp().getRequest().headers['x-workspace-id'];
  const parsed = WorkspaceId.safeParse(header);
  if (!parsed.success) throw new BadRequestException('x-workspace-id must be a workspace uuid');
  return parsed.data;
});
