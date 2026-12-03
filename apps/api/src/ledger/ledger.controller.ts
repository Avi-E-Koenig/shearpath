import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { CommandTarget, Database, WorkspaceId } from '@shearpath/platform';
import { balances, dispatch, listLocations, listTransfers, receive, requestTransfer } from '@shearpath/stock-ledger';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import {
  ApiProblems,
  BalanceList,
  LocationList,
  ReceiveTransferRequest,
  ReceiveTransferResponse,
  RequestTransferRequest,
  RequestTransferResponse,
  Transfer,
  TransferList,
} from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** The stock ledger: locations, balances, and two-sided transfers (ADR 0003). */
@ApiTags('ledger')
@InWorkspace()
@Controller('ledger')
export class LedgerController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('locations')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: LocationList })
  @ZodSerializerDto(LocationList)
  locations(@Workspace() workspaceId: WorkspaceId): Promise<LocationList> {
    return runQuery(this.db, workspaceId, listLocations);
  }

  @Get('balances')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: BalanceList })
  @ZodSerializerDto(BalanceList)
  balances(@Workspace() workspaceId: WorkspaceId): Promise<BalanceList> {
    return runQuery(this.db, workspaceId, (tx) => balances(tx));
  }

  @Get('transfers')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: TransferList })
  @ZodSerializerDto(TransferList)
  transfers(@Workspace() workspaceId: WorkspaceId): Promise<TransferList> {
    return runQuery(this.db, workspaceId, listTransfers);
  }

  /** A requested move between two locations; nothing moves until it is dispatched. */
  @Post('transfers')
  @Roles('warehouse')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: RequestTransferResponse })
  @ApiProblems(404, 422)
  @ZodSerializerDto(RequestTransferResponse)
  requestTransfer(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() command: RequestTransferRequest,
  ): Promise<RequestTransferResponse> {
    return runCommand(this.db, workspaceId, target, command, requestTransfer);
  }

  /** The dispatcher's confirmation: the whole quantity moves to in transit. Lots go through issue instead. */
  @Post('transfers/:id/dispatch')
  @Roles('warehouse')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: Transfer })
  @ApiProblems(404, 409)
  @ZodSerializerDto(Transfer)
  dispatch(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) transferId: string,
  ): Promise<Transfer> {
    return runCommand(this.db, workspaceId, target, { transferId }, (tx, command) => dispatch(tx, command));
  }

  /** The receiver's confirmation of what arrived; a short receipt leaves the rest in transit. */
  @Post('transfers/:id/receive')
  @Roles('warehouse', 'operator')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: ReceiveTransferResponse })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(ReceiveTransferResponse)
  receive(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) transferId: string,
    @Body() body: ReceiveTransferRequest,
  ): Promise<ReceiveTransferResponse> {
    return runCommand(this.db, workspaceId, target, { transferId, quantity: body.quantity }, receive);
  }
}
