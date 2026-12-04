import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { approveOrder, approveRevision, getImport, importOrders, listOrders, orderTimeline, rejectOrder, rejectRevision } from '@shearpath/ordering';
import { plannedOrderItems } from '@shearpath/planning';
import type { CommandTarget, Database, WorkspaceId } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import {
  ApiProblems,
  DecideOrderRequest,
  DecideOrderResponse,
  DecideRevisionResponse,
  ImportOrdersRequest,
  ImportOrdersResponse,
  OrderImport,
  OrderList,
  OrderTimeline,
} from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** Ordering's REST surface: one thin layer over the package's commands and queries (ADR 0017). */
@ApiTags('ordering')
@InWorkspace()
@Controller('ordering')
export class OrderingController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Demo step 2: one delivery of orders from the upstream system. Each record is validated on its
   * own: the response gives every record's outcome, with field errors for those rejected. A changed
   * revision of an order already imported becomes its new revision, pending approval, and alerts the
   * planner (release B).
   */
  @Post('imports')
  @Roles('planner')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: ImportOrdersResponse })
  @ZodSerializerDto(ImportOrdersResponse)
  import(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() body: ImportOrdersRequest,
  ): Promise<ImportOrdersResponse> {
    const command = { sourceSystem: body.sourceSystem, transport: 'api' as const, orders: body.orders };
    return runCommand(this.db, workspaceId, target, command, (tx, received) => importOrders(tx, received, { plannedOrderItems }));
  }

  /** Demo step 2: the order approver accepts a pending order whole. */
  @Post('orders/:id/approve')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: DecideOrderResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(DecideOrderResponse)
  async approve(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) orderId: string,
    @Body() body: DecideOrderRequest,
  ): Promise<DecideOrderResponse> {
    const { status } = await runCommand(this.db, workspaceId, target, { orderId, ...body }, approveOrder);
    return { orderId, status };
  }

  /** The order approver rejects a pending order whole; none of it will be planned. */
  @Post('orders/:id/reject')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: DecideOrderResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(DecideOrderResponse)
  async reject(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) orderId: string,
    @Body() body: DecideOrderRequest,
  ): Promise<DecideOrderResponse> {
    const { status } = await runCommand(this.db, workspaceId, target, { orderId, ...body }, rejectOrder);
    return { orderId, status };
  }

  /**
   * The order approver accepts a revision pending approval: its items become the order's demand. An
   * order already in production raises the planner's exception task instead of being rewritten.
   */
  @Post('orders/:id/revisions/:revision/approve')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: DecideRevisionResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(DecideRevisionResponse)
  async approveRevision(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) orderId: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Body() body: DecideOrderRequest,
  ): Promise<DecideRevisionResponse> {
    const command = { orderId, revision, ...body };
    const decided = await runCommand(this.db, workspaceId, target, command, (tx, received) =>
      approveRevision(tx, received, { plannedOrderItems }),
    );
    return { orderId, revision, ...decided };
  }

  /** The order approver rejects a revision pending approval; the order stays at its current revision. */
  @Post('orders/:id/revisions/:revision/reject')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: DecideRevisionResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(DecideRevisionResponse)
  async rejectRevision(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) orderId: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Body() body: DecideOrderRequest,
  ): Promise<DecideRevisionResponse> {
    const { status } = await runCommand(this.db, workspaceId, target, { orderId, revision, ...body }, rejectRevision);
    return { orderId, revision, status };
  }

  @Get('orders')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: OrderList })
  @ZodSerializerDto(OrderList)
  orders(@Workspace() workspaceId: WorkspaceId): Promise<OrderList> {
    return runQuery(this.db, workspaceId, listOrders);
  }

  /** An import's status lookup: its counts and every record's outcome and errors. */
  @Get('imports/:id')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: OrderImport })
  @ApiProblems(404)
  @ZodSerializerDto(OrderImport)
  importStatus(@Workspace() workspaceId: WorkspaceId, @Param('id', ParseUUIDPipe) importId: string): Promise<OrderImport> {
    return runQuery(this.db, workspaceId, (tx) => getImport(tx, importId));
  }

  /**
   * The order's timeline: every step recorded about it (import, approval, planning, production,
   * revisions and their tasks), each with what happened, which role did it and when, oldest first.
   */
  @Get('orders/:id/timeline')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: OrderTimeline })
  @ApiProblems(404)
  @ZodSerializerDto(OrderTimeline)
  timeline(@Workspace() workspaceId: WorkspaceId, @Param('id', ParseUUIDPipe) orderId: string): Promise<OrderTimeline> {
    return runQuery(this.db, workspaceId, (tx) => orderTimeline(tx, orderId));
  }
}
