import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { getReservation, issueAgainstReservation, listLots, recordIntake } from '@shearpath/inventory';
import { type CommandTarget, type Database, DomainRefusal, type WorkspaceId } from '@shearpath/platform';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import {
  ApiProblems,
  IssueReservationRequest,
  IssueReservationResponse,
  LotList,
  RecordIntakeRequest,
  RecordIntakeResponse,
  Reservation,
} from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import { ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** Inventory's REST surface: one thin layer over the package's commands and queries (ADR 0017). */
@ApiTags('inventory')
@InWorkspace()
@Controller('inventory')
export class InventoryController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Demo step 1: intake of raw sheets as a new lot at a warehouse location. */
  @Post('lots')
  @Roles('warehouse')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: RecordIntakeResponse })
  @ApiProblems(404)
  @ZodSerializerDto(RecordIntakeResponse)
  recordIntake(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() command: RecordIntakeRequest,
  ): Promise<RecordIntakeResponse> {
    return runCommand(this.db, workspaceId, target, command, recordIntake);
  }

  /**
   * Demo step 4: the reservation's sheets leave the warehouse on a requested transfer, which this
   * dispatches. The reservation becomes issued; it is issued whole or not at all.
   */
  @Post('reservations/:id/issue')
  @Roles('warehouse')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: IssueReservationResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(IssueReservationResponse)
  async issue(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) reservationId: string,
    @Body() body: IssueReservationRequest,
  ): Promise<IssueReservationResponse> {
    const command = { reservationId, transferId: body.transferId };
    await runCommand(this.db, workspaceId, target, command, issueAgainstReservation);
    return command;
  }

  @Get('reservations/:id')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: Reservation })
  @ApiProblems(404)
  @ZodSerializerDto(Reservation)
  reservation(@Workspace() workspaceId: WorkspaceId, @Param('id', ParseUUIDPipe) reservationId: string): Promise<Reservation> {
    return runQuery(this.db, workspaceId, async (tx) => {
      const found = await getReservation(tx, reservationId);
      if (!found) throw new DomainRefusal({ status: 404, code: 'reservation-not-found', detail: 'no such reservation' });
      return found;
    });
  }

  @Get('lots')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: LotList })
  @ZodSerializerDto(LotList)
  lots(@Workspace() workspaceId: WorkspaceId): Promise<LotList> {
    return runQuery(this.db, workspaceId, listLots);
  }
}
