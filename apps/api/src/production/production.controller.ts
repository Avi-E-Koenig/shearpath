import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type CommandTarget, type Database, type WorkspaceId } from '@shearpath/platform';
import { decideSurplus, listStations, listSurplusGroups, orderLineage, reportCut, reportFold } from '@shearpath/production';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import {
  ApiProblems,
  DecideSurplusRequest,
  LineageQuery,
  OrderLineage,
  ReportRequest,
  ReportResponse,
  StationList,
  SurplusDecision,
  SurplusGroupList,
} from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import type { Actor } from '@shearpath/contracts';
import { ActingActor, ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** Production's REST surface: one thin layer over the package's commands (ADR 0017). */
@ApiTags('production')
@InWorkspace()
@Controller('production')
export class ProductionController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * The operator reports a run at their station, which must perform the operation. A cut (demo step 5)
   * consumes the job's sheets once at the station's input, puts one part group per work order at its
   * output and sends scrap straight to the scrap location. A fold (step 6) turns a whole cut part
   * group at the station's input into a folded one at its output.
   */
  @Post('reports')
  @Roles('operator')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiBody({ type: ReportRequest })
  @ApiCreatedResponse({ type: ReportResponse })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(ReportResponse)
  report(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    // The body's type is a union, so the global pipe can't find its schema from the parameter.
    @Body(new ZodValidationPipe(ReportRequest)) command: ReportRequest,
  ): Promise<ReportResponse> {
    return command.operation === 'cut'
      ? runCommand(this.db, workspaceId, target, command, reportCut)
      : runCommand(this.db, workspaceId, target, command, reportFold);
  }

  /**
   * Demo step 7: the manager traces an order, by its upstream id, from its parts wherever they are
   * now back to the lot, cutting job and layout they were cut from.
   */
  @Get('lineage')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: OrderLineage })
  @ApiProblems(404, 409)
  @ZodSerializerDto(OrderLineage)
  lineage(@Workspace() workspaceId: WorkspaceId, @Query() query: LineageQuery): Promise<OrderLineage> {
    return runQuery(this.db, workspaceId, (tx) => orderLineage(tx, { sourceOrderId: query.order, sourceSystem: query.sourceSystem }));
  }

  /** The workspace's stations, by code: each one's input and output locations and the operations it performs. */
  @Get('stations')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: StationList })
  @ZodSerializerDto(StationList)
  stations(@Workspace() workspaceId: WorkspaceId): Promise<StationList> {
    return runQuery(this.db, workspaceId, (tx) => listStations(tx));
  }

  /** Every surplus part group, oldest first: where its parts are, and the planner's disposition once decided. */
  @Get('surplus-groups')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: SurplusGroupList })
  @ZodSerializerDto(SurplusGroupList)
  surplusGroups(@Workspace() workspaceId: WorkspaceId): Promise<SurplusGroupList> {
    return runQuery(this.db, workspaceId, (tx) => listSurplusGroups(tx));
  }

  /**
   * The planner, holding the group's surplus task, decides: keep as general stock. The parts leave
   * their order's demand where they lie, with their lineage; deciding again changes nothing.
   */
  @Post('surplus-groups/:id/decision')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: SurplusDecision })
  @ApiProblems(404, 409)
  @ZodSerializerDto(SurplusDecision)
  decideSurplus(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) partGroupId: string,
    @Body() body: DecideSurplusRequest,
    @ActingActor() actor: Actor,
  ): Promise<SurplusDecision> {
    return runCommand(this.db, workspaceId, target, { partGroupId, disposition: body.disposition, actor }, decideSurplus);
  }
}
