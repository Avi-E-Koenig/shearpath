import { Body, Controller, Get, HttpCode, Inject, Logger, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiAcceptedResponse, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  createCuttingJob,
  getCuttingJob,
  largestSolveMb,
  listCuttingJobs,
  listCuttingProfiles,
  releaseCuttingJob,
  requestSolve,
  reserveForCuttingJob,
} from '@shearpath/planning';
import { type CommandTarget, type Database, DomainRefusal, inUnitOfWork, type WorkspaceId } from '@shearpath/platform';
import { proposeWorkOrderRevision, releaseWorkOrderRevision } from '@shearpath/production';
import { ZodSerializerDto } from 'nestjs-zod';
import { loadConfig } from '../config.ts';
import { DATABASE } from '../database.ts';
import { runCommand, runQuery } from '../http/command.ts';
import {
  ApiProblems,
  CreateCuttingJobRequest,
  CreateCuttingJobResponse,
  CuttingJob,
  CuttingJobList,
  CuttingProfileList,
  ReleaseCuttingJobRequest,
  ReleaseCuttingJobResponse,
  ReleaseWorkOrderRevisionRequest,
  ReleaseWorkOrderRevisionResponse,
  WorkOrderRevisionProposal,
  WorkOrderRevisionProposalQuery,
  RequestSolveRequest,
  RequestSolveResponse,
  ReserveCuttingJobResponse,
} from '../http/dtos.ts';
import { Idempotency, IdempotentCommand } from '../http/idempotency.ts';
import type { Actor } from '@shearpath/contracts';
import { ActingActor, ANY_BUSINESS_ROLE, InWorkspace, Roles, Workspace } from '../http/workspace.ts';

/** Planning's REST surface: one thin layer over the package's commands and queries (ADR 0017). */
@ApiTags('planning')
@InWorkspace()
@Controller('planning')
export class PlanningController {
  private readonly logger = new Logger(PlanningController.name);
  /** The most memory one solve may ask for, given the solver workers' container limit (#125). */
  private readonly largestSolveMb = (({ SOLVER_WORKER_MEMORY, SOLVER_CONCURRENCY }) => largestSolveMb(SOLVER_WORKER_MEMORY, SOLVER_CONCURRENCY))(loadConfig());

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('cutting-profiles')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: CuttingProfileList })
  @ZodSerializerDto(CuttingProfileList)
  profiles(@Workspace() workspaceId: WorkspaceId): Promise<CuttingProfileList> {
    return runQuery(this.db, workspaceId, listCuttingProfiles);
  }

  /**
   * Demo step 3: a cutting job for accepted order items from one lot. Each item becomes a released
   * work order; the precomputed demo layout becomes a candidate when it fits the job.
   */
  @Post('cutting-jobs')
  @Roles('planner')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: CreateCuttingJobResponse })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(CreateCuttingJobResponse)
  create(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() command: CreateCuttingJobRequest,
  ): Promise<CreateCuttingJobResponse> {
    return runCommand(this.db, workspaceId, target, command, createCuttingJob);
  }

  @Get('cutting-jobs')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: CuttingJobList })
  @ZodSerializerDto(CuttingJobList)
  jobs(@Workspace() workspaceId: WorkspaceId): Promise<CuttingJobList> {
    return runQuery(this.db, workspaceId, listCuttingJobs);
  }

  @Get('cutting-jobs/:id')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: CuttingJob })
  @ApiProblems(404)
  @ZodSerializerDto(CuttingJob)
  job(@Workspace() workspaceId: WorkspaceId, @Param('id', ParseUUIDPipe) cuttingJobId: string): Promise<CuttingJob> {
    return runQuery(this.db, workspaceId, (tx) => getCuttingJob(tx, cuttingJobId));
  }

  /**
   * Demo step 3's re-solve: queues a live solve of a draft job for a solver worker (ADR 0009,
   * ADR 0010). The api never runs the solver; LayoutCandidateReady or SolveFailed follows.
   */
  @Post('cutting-jobs/:id/solve')
  @Roles('planner')
  @HttpCode(202)
  @IdempotentCommand()
  @ApiAcceptedResponse({ type: RequestSolveResponse })
  @ApiProblems(404, 409, 422)
  @ZodSerializerDto(RequestSolveResponse)
  async solve(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) cuttingJobId: string,
    @Body() settings: RequestSolveRequest,
  ): Promise<RequestSolveResponse> {
    // The idempotency hash covers the request alone; the workers' memory ceiling is config.
    const queued = await runCommand(this.db, workspaceId, target, { cuttingJobId, settings }, (tx, command) =>
      requestSolve(tx, { ...command, largestSolveMb: this.largestSolveMb }),
    );
    return { cuttingJobId, state: 'queued', ...queued };
  }

  /**
   * Demo step 3: the planner releases a candidate, then its sheets are reserved in a transaction of
   * their own (architecture.md §4). A refused reservation leaves the release standing: the job
   * awaits one, and the response says why. A repeat of the request retries the reservation.
   */
  @Post('cutting-jobs/:id/release')
  @Roles('planner')
  @HttpCode(200)
  @IdempotentCommand()
  @ApiOkResponse({ type: ReleaseCuttingJobResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(ReleaseCuttingJobResponse)
  async release(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Param('id', ParseUUIDPipe) cuttingJobId: string,
    @Body() body: ReleaseCuttingJobRequest,
  ): Promise<ReleaseCuttingJobResponse> {
    const released = await runCommand(this.db, workspaceId, target, { cuttingJobId, ...body }, releaseCuttingJob);
    return { cuttingJobId, ...released, reservation: await this.reserveAfterRelease(workspaceId, cuttingJobId) };
  }

  /**
   * The release is committed by now, so a failure here must not read as a failed release: the job
   * is answered as released with no reservation yet, and POST .../reserve retries it.
   */
  private async reserveAfterRelease(workspaceId: WorkspaceId, cuttingJobId: string): Promise<ReleaseCuttingJobResponse['reservation']> {
    try {
      return await inUnitOfWork(this.db, workspaceId, (tx) => reserveForCuttingJob(tx, { cuttingJobId }));
    } catch (error) {
      if (error instanceof DomainRefusal) throw error;
      this.logger.error(`reserving cutting job ${cuttingJobId} after its release failed`, error instanceof Error ? error.stack : error);
      return { status: 'not-requested' };
    }
  }

  /**
   * Retries the reservation of a released job awaiting one; once reserved, answers with it. Not
   * keyed for idempotency on purpose: a stored "awaiting" would replay instead of retrying, and the
   * job's own state already makes a repeat harmless.
   */
  @Post('cutting-jobs/:id/reserve')
  @Roles('planner')
  @HttpCode(200)
  @ApiOkResponse({ type: ReserveCuttingJobResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(ReserveCuttingJobResponse)
  async reserve(
    @Workspace() workspaceId: WorkspaceId,
    @Param('id', ParseUUIDPipe) cuttingJobId: string,
  ): Promise<ReserveCuttingJobResponse> {
    const reservation = await inUnitOfWork(this.db, workspaceId, (tx) => reserveForCuttingJob(tx, { cuttingJobId }));
    return { cuttingJobId, reservation };
  }

  /**
   * What releasing a work order revision for an order item's approved revision would do: the new
   * quantity, and the unfolded cut group split where it lies into what continues and what is held
   * as surplus. For the planner to confirm (Work Order Revision).
   */
  @Get('work-order-revisions/proposal')
  @Roles(...ANY_BUSINESS_ROLE)
  @ApiOkResponse({ type: WorkOrderRevisionProposal })
  @ApiProblems(404, 409)
  @ZodSerializerDto(WorkOrderRevisionProposal)
  proposal(@Workspace() workspaceId: WorkspaceId, @Query() query: WorkOrderRevisionProposalQuery): Promise<WorkOrderRevisionProposal> {
    return runQuery(this.db, workspaceId, (tx) => proposeWorkOrderRevision(tx, query.orderItemId));
  }

  /**
   * The planner releases the proposed work order revision, resolving the revision exception they
   * claimed: the split is posted, the station holding the parts must acknowledge before folding
   * more, and the surplus waits for the planner's decision.
   */
  @Post('work-order-revisions')
  @Roles('planner')
  @HttpCode(201)
  @IdempotentCommand()
  @ApiCreatedResponse({ type: ReleaseWorkOrderRevisionResponse })
  @ApiProblems(404, 409)
  @ZodSerializerDto(ReleaseWorkOrderRevisionResponse)
  releaseRevision(
    @Workspace() workspaceId: WorkspaceId,
    @Idempotency() target: CommandTarget,
    @Body() body: ReleaseWorkOrderRevisionRequest,
    @ActingActor() actor: Actor,
  ): Promise<ReleaseWorkOrderRevisionResponse> {
    return runCommand(this.db, workspaceId, target, { ...body, actor }, releaseWorkOrderRevision);
  }
}
