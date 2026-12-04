import { applyDecorators } from '@nestjs/common';
import { type ApiHeaderOptions, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import * as contracts from '@shearpath/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// nestjs-zod DTOs over the shared contracts: validation, serialization and OpenAPI from one
// schema (ADR 0012). OpenAPI names each component after its class, hence no Dto suffix.
export class Session extends createZodDto(contracts.Session) {}
export class SignInRequest extends createZodDto(contracts.SignInRequest) {}
export class ChangePasswordRequest extends createZodDto(contracts.ChangePasswordRequest) {}
export class SwitchWorkspaceRequest extends createZodDto(contracts.SwitchWorkspaceRequest) {}
export class Member extends createZodDto(contracts.Member) {}
export class MemberList extends createZodDto(contracts.MemberList) {}
export class CreateMemberRequest extends createZodDto(contracts.CreateMemberRequest) {}
export class AddMemberRequest extends createZodDto(contracts.AddMemberRequest) {}
export class ChangeRolesRequest extends createZodDto(contracts.ChangeRolesRequest) {}
export class CreatedMember extends createZodDto(contracts.CreatedMember) {}
export class PasswordReset extends createZodDto(contracts.PasswordReset) {}
export class Location extends createZodDto(contracts.Location) {}
export class LocationList extends createZodDto(contracts.LocationList) {}
export class Balance extends createZodDto(contracts.Balance) {}
export class BalanceList extends createZodDto(contracts.BalanceList) {}
export class Lot extends createZodDto(contracts.Lot) {}
export class LotList extends createZodDto(contracts.LotList) {}
export class Reservation extends createZodDto(contracts.Reservation) {}
export class RecordIntakeRequest extends createZodDto(contracts.RecordIntakeRequest) {}
export class RecordIntakeResponse extends createZodDto(contracts.RecordIntakeResponse) {}
export class RequestTransferRequest extends createZodDto(contracts.RequestTransferRequest) {}
export class RequestTransferResponse extends createZodDto(contracts.RequestTransferResponse) {}
export class Transfer extends createZodDto(contracts.Transfer) {}
export class TransferList extends createZodDto(contracts.TransferList) {}
export class ReceiveTransferRequest extends createZodDto(contracts.ReceiveTransferRequest) {}
export class ReceiveTransferResponse extends createZodDto(contracts.ReceiveTransferResponse) {}
export class IssueReservationRequest extends createZodDto(contracts.IssueReservationRequest) {}
export class IssueReservationResponse extends createZodDto(contracts.IssueReservationResponse) {}
export class ImportOrdersRequest extends createZodDto(contracts.ImportOrdersRequest) {}
export class ImportOrdersResponse extends createZodDto(contracts.ImportOrdersResponse) {}
export class OrderImport extends createZodDto(contracts.OrderImport) {}
export class Order extends createZodDto(contracts.Order) {}
export class OrderList extends createZodDto(contracts.OrderList) {}
export class OrderTimeline extends createZodDto(contracts.OrderTimeline) {}
export class InboxQuery extends createZodDto(contracts.InboxQuery) {}
export class Alert extends createZodDto(contracts.Alert) {}
export class Inbox extends createZodDto(contracts.Inbox) {}
export class Task extends createZodDto(contracts.Task) {}
export class OpenTaskList extends createZodDto(contracts.OpenTaskList) {}
export class DecideRevisionResponse extends createZodDto(contracts.DecideRevisionResponse) {}
export class WorkOrderRevisionProposalQuery extends createZodDto(contracts.WorkOrderRevisionProposalQuery) {}
export class WorkOrderRevisionProposal extends createZodDto(contracts.WorkOrderRevisionProposal) {}
export class ReleaseWorkOrderRevisionRequest extends createZodDto(contracts.ReleaseWorkOrderRevisionRequest) {}
export class ReleaseWorkOrderRevisionResponse extends createZodDto(contracts.ReleaseWorkOrderRevisionResponse) {}
export class StationList extends createZodDto(contracts.StationList) {}
export class SurplusGroupList extends createZodDto(contracts.SurplusGroupList) {}
export class DecideSurplusRequest extends createZodDto(contracts.DecideSurplusRequest) {}
export class SurplusDecision extends createZodDto(contracts.SurplusDecision) {}
export class DecideOrderRequest extends createZodDto(contracts.DecideOrderRequest) {}
export class DecideOrderResponse extends createZodDto(contracts.DecideOrderResponse) {}
export class CuttingProfile extends createZodDto(contracts.CuttingProfile) {}
export class CuttingProfileList extends createZodDto(contracts.CuttingProfileList) {}
export class CreateCuttingJobRequest extends createZodDto(contracts.CreateCuttingJobRequest) {}
export class CreateCuttingJobResponse extends createZodDto(contracts.CreateCuttingJobResponse) {}
export class CuttingJob extends createZodDto(contracts.CuttingJob) {}
export class CuttingJobList extends createZodDto(contracts.CuttingJobList) {}
export class ReleaseCuttingJobRequest extends createZodDto(contracts.ReleaseCuttingJobRequest) {}
export class ReleaseCuttingJobResponse extends createZodDto(contracts.ReleaseCuttingJobResponse) {}
export class ReserveCuttingJobResponse extends createZodDto(contracts.ReserveCuttingJobResponse) {}
export class RequestSolveRequest extends createZodDto(contracts.RequestSolveRequest) {}
export class RequestSolveResponse extends createZodDto(contracts.RequestSolveResponse) {}
export class LineageQuery extends createZodDto(contracts.LineageQuery) {}
export class OrderLineage extends createZodDto(contracts.OrderLineage) {}

/** Names a DTO made from a union: OpenAPI takes the class name, and every unnamed one shares a default. */
const named = <T extends object>(name: string, dto: T): T => Object.defineProperty(dto, 'name', { value: name });

// A cut or a fold: a union can't be a class, so these DTOs are values, and their types come apart.
export const ReportRequest = named('ReportRequest', createZodDto(contracts.ReportRequest));
export type ReportRequest = z.infer<typeof contracts.ReportRequest>;
export const ReportResponse = named('ReportResponse', createZodDto(contracts.ReportResponse));
export type ReportResponse = z.infer<typeof contracts.ReportResponse>;
export class Problem extends createZodDto(contracts.Problem) {}

/** A header's OpenAPI schema from the zod schema that parses it. */
export const headerSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' }) as ApiHeaderOptions['schema'];

/** Documents error responses as problem details. */
export const ApiProblems = (...statuses: number[]) =>
  applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: 'Problem details (RFC 9457)',
        content: { 'application/problem+json': { schema: { $ref: getSchemaPath(Problem) } } },
      }),
    ),
  );
