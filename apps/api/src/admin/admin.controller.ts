import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  addExistingMember,
  type Administrator,
  changeRoles,
  createMember,
  listMembers,
  removeMember,
  resetPassword,
  type Revoking,
} from '@shearpath/auth';
import type { Database } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { AUTH_DATABASE } from '../database.ts';
import {
  AddMemberRequest,
  ApiProblems,
  ChangeRolesRequest,
  CreatedMember,
  CreateMemberRequest,
  Member,
  MemberList,
  PasswordReset,
} from '../http/dtos.ts';
import { ActingAdministrator, InWorkspace, Roles } from '../http/workspace.ts';
import { LiveGateway } from '../live/live.gateway.ts';

/**
 * The administrator's own workspace's members (#184, ADR 0022): only the administrator role, and
 * only the workspace their session is in. Each change takes effect at once: the sessions it ends
 * are revoked and their sockets dropped, and it is an outbox event with the administrator as actor.
 * Not idempotent by key: a stored response would keep a temporary password, which is shown once.
 */
@ApiTags('admin')
@InWorkspace()
@Controller('admin/members')
export class AdminController {
  constructor(
    @Inject(AUTH_DATABASE) private readonly auth: Database,
    @Inject(LiveGateway) private readonly live: LiveGateway,
  ) {}

  private drop<T extends Revoking>(changed: T): T {
    for (const id of changed.revoked) this.live.disconnectSession(id);
    return changed;
  }

  /** The workspace's members, by username, with their roles here. */
  @Get()
  @Roles('administrator')
  @ApiOkResponse({ type: MemberList })
  @ZodSerializerDto(MemberList)
  async list(@ActingAdministrator() admin: Administrator): Promise<MemberList> {
    return { members: await listMembers(this.auth, admin) };
  }

  /** A new account, as a member with these roles. Its temporary password is in this response only. */
  @Post()
  @Roles('administrator')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: CreatedMember })
  @ApiProblems(409, 422)
  @ZodSerializerDto(CreatedMember)
  create(@ActingAdministrator() admin: Administrator, @Body() body: CreateMemberRequest): Promise<CreatedMember> {
    return createMember(this.auth, admin, body);
  }

  /** An existing account, by username, as a member with these roles. */
  @Post('existing')
  @Roles('administrator')
  @HttpCode(201)
  @ApiCreatedResponse({ type: Member })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(Member)
  add(@ActingAdministrator() admin: Administrator, @Body() body: AddMemberRequest): Promise<Member> {
    return addExistingMember(this.auth, admin, body);
  }

  /** The member's roles here, all of them; their sessions in this workspace end. */
  @Put(':accountId/roles')
  @Roles('administrator')
  @ApiOkResponse({ type: Member })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(Member)
  async changeRoles(
    @ActingAdministrator() admin: Administrator,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: ChangeRolesRequest,
  ): Promise<Member> {
    return this.drop(await changeRoles(this.auth, admin, accountId, body)).member;
  }

  /** Removes the member from this workspace; their sessions here end. The account remains. */
  @Delete(':accountId')
  @Roles('administrator')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblems(404, 409)
  async remove(@ActingAdministrator() admin: Administrator, @Param('accountId', ParseUUIDPipe) accountId: string): Promise<void> {
    this.drop(await removeMember(this.auth, admin, accountId));
  }

  /**
   * A new temporary password for the member, in this response only; every session of the account
   * ends. Refused for an account that also belongs to a workspace the administrator doesn't administer.
   */
  @Post(':accountId/password-reset')
  @Roles('administrator')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PasswordReset })
  // 403 account-in-other-workspaces is documented with the role guard's 403 (@Roles), which every
  // administrator endpoint carries: listing it here again would only repeat that response (#199).
  @ApiProblems(404, 409)
  @ZodSerializerDto(PasswordReset)
  async reset(@ActingAdministrator() admin: Administrator, @Param('accountId', ParseUUIDPipe) accountId: string): Promise<PasswordReset> {
    const { temporaryPassword } = this.drop(await resetPassword(this.auth, admin, accountId));
    return { temporaryPassword };
  }
}
