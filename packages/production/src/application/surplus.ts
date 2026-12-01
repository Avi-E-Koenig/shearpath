import { event } from '@shearpath/contracts';
import { resolveTask, unresolvedTasksFor } from '@shearpath/coordination';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { balances, listLocations } from '@shearpath/stock-ledger';
import {
  type Disposition,
  insertDisposition,
  selectDisposition,
  selectPartGroup,
  selectSurplusGroups,
  type SurplusGroup,
} from '../infrastructure/production-sql.ts';

// The planner's decision on surplus (Output Variance, Mid-Production Change Story). Release B has
// one disposition: keep as general stock. The parts leave their order's demand where they lie; no
// stock moves, the cut report is untouched, and the group keeps its lineage and the order item it
// was originally made for.

const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};

export interface DecideSurplus {
  readonly partGroupId: string;
  readonly disposition: Disposition['disposition'];
}

export interface SurplusDecided {
  readonly partGroupId: string;
  readonly disposition: Disposition['disposition'];
  readonly decidedAt: string;
}

/**
 * The planner, holding the group's surplus-decision task, keeps the surplus as general stock: the
 * decision is recorded and the task resolved, in one unit of work. Deciding again returns the
 * decision already made and changes nothing; deciding before claiming the task is refused.
 */
export async function decideSurplus(tx: WorkspaceTx, command: DecideSurplus): Promise<SurplusDecided> {
  const group = await selectPartGroup(tx, command.partGroupId);
  if (!group) refuse(404, 'part-group-not-found', 'no such part group');
  if (!group!.surplus) refuse(409, 'part-group-not-surplus', 'only surplus parts get a disposition');

  const decided = await selectDisposition(tx, command.partGroupId);
  if (decided) {
    if (decided.disposition !== command.disposition) refuse(409, 'surplus-already-decided', `the surplus was already decided: ${decided.disposition}`);
    return decided;
  }

  const task = (await unresolvedTasksFor(tx, { type: 'part_group', id: command.partGroupId })).find((found) => found.kind === 'surplus-decision');
  if (!task) throw new Error(`surplus group ${command.partGroupId} has neither a decision nor an open surplus task`);
  await resolveTask(tx, { taskId: task.id, by: 'planner', resolution: 'kept as general stock' });

  if (!(await insertDisposition(tx, command.partGroupId, command.disposition))) {
    throw new Error(`surplus group ${command.partGroupId} was decided while its task was open`);
  }
  await recordEvent(
    tx,
    event('SurplusDecided', 1, {
      partGroupId: command.partGroupId,
      disposition: command.disposition,
      orderItemId: group!.orderItemId,
      workOrderId: group!.workOrderId,
      pieces: group!.pieces,
      taskId: task.id,
    }),
  );
  return (await selectDisposition(tx, command.partGroupId))!;
}

export interface SurplusGroupView extends SurplusGroup {
  readonly locations: { locationId: string; code: string; quantity: number }[];
}

/** Every surplus group, oldest first, with where its parts are and the planner's disposition once decided. */
export async function listSurplusGroups(tx: WorkspaceTx): Promise<SurplusGroupView[]> {
  const groups = await selectSurplusGroups(tx);
  const codes = new Map((await listLocations(tx)).map((location) => [location.id, location.code]));
  const views = [];
  for (const group of groups) {
    const held = await balances(tx, { itemId: group.stockItemId });
    views.push({ ...group, locations: held.map((b) => ({ locationId: b.locationId, code: codes.get(b.locationId)!, quantity: b.quantity })) });
  }
  return views;
}
