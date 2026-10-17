import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Database, WorkspaceId } from '@shearpath/platform';
import { balances, listLocations } from '@shearpath/stock-ledger';
import { ZodSerializerDto } from 'nestjs-zod';
import { DATABASE } from '../database.ts';
import { runQuery } from '../http/command.ts';
import { BalanceList, LocationList } from '../http/dtos.ts';
import { InWorkspace, Workspace } from '../http/workspace.ts';

/** The stock ledger's queries: locations, and every non-zero balance. */
@ApiTags('ledger')
@InWorkspace()
@Controller('ledger')
export class LedgerController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('locations')
  @ApiOkResponse({ type: LocationList })
  @ZodSerializerDto(LocationList)
  locations(@Workspace() workspaceId: WorkspaceId): Promise<LocationList> {
    return runQuery(this.db, workspaceId, listLocations);
  }

  @Get('balances')
  @ApiOkResponse({ type: BalanceList })
  @ZodSerializerDto(BalanceList)
  balances(@Workspace() workspaceId: WorkspaceId): Promise<BalanceList> {
    return runQuery(this.db, workspaceId, (tx) => balances(tx));
  }
}
