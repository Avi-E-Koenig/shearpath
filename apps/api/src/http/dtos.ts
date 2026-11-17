import { applyDecorators } from '@nestjs/common';
import { type ApiHeaderOptions, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import * as contracts from '@shearpath/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// nestjs-zod DTOs over the shared contracts: validation, serialization and OpenAPI from one
// schema (ADR 0012). OpenAPI names each component after its class, hence no Dto suffix.
export class Session extends createZodDto(contracts.Session) {}
export class Location extends createZodDto(contracts.Location) {}
export class LocationList extends createZodDto(contracts.LocationList) {}
export class Balance extends createZodDto(contracts.Balance) {}
export class BalanceList extends createZodDto(contracts.BalanceList) {}
export class Lot extends createZodDto(contracts.Lot) {}
export class LotList extends createZodDto(contracts.LotList) {}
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
export class DecideOrderRequest extends createZodDto(contracts.DecideOrderRequest) {}
export class DecideOrderResponse extends createZodDto(contracts.DecideOrderResponse) {}
export class CuttingProfile extends createZodDto(contracts.CuttingProfile) {}
export class CuttingProfileList extends createZodDto(contracts.CuttingProfileList) {}
export class CreateCuttingJobRequest extends createZodDto(contracts.CreateCuttingJobRequest) {}
export class CreateCuttingJobResponse extends createZodDto(contracts.CreateCuttingJobResponse) {}
export class CuttingJob extends createZodDto(contracts.CuttingJob) {}
export class ReleaseCuttingJobRequest extends createZodDto(contracts.ReleaseCuttingJobRequest) {}
export class ReleaseCuttingJobResponse extends createZodDto(contracts.ReleaseCuttingJobResponse) {}
export class ReserveCuttingJobResponse extends createZodDto(contracts.ReserveCuttingJobResponse) {}
export class ReportCutRequest extends createZodDto(contracts.ReportCutRequest) {}
export class ReportCutResponse extends createZodDto(contracts.ReportCutResponse) {}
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
