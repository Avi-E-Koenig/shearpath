// Production's rules for a cut report (Production report, Run). Pure, no I/O.

/** What the released layout says one cut run yields: the plan the operator's report is checked against. */
export interface CutPlan {
  readonly sheets: number;
  readonly workOrders: readonly { readonly workOrderId: string; readonly quantity: number }[];
  /** Each scrap strip's size, from the layout's offcuts (Scrap Record Shape). */
  readonly scrapStrips: readonly { readonly widthMm: number; readonly lengthMm: number }[];
}

/** The sheets of a released layout, as far as the cut plan reads them. */
export interface PlannedSheet {
  /** The sheet's waste: a strip per trimmed edge, then the offcuts. The kerf is dust, in no strip. */
  readonly waste: readonly { readonly widthMm: number; readonly lengthMm: number }[];
}

/** The plan a released layout makes of one cut run: its sheets, each work order's parts, and every waste strip as scrap. */
export function cutPlan(sheets: readonly PlannedSheet[], workOrders: CutPlan['workOrders']): CutPlan {
  return {
    sheets: sheets.length,
    workOrders: workOrders.map(({ workOrderId, quantity }) => ({ workOrderId, quantity })),
    scrapStrips: sheets.flatMap((sheet) => sheet.waste.map(({ widthMm, lengthMm }) => ({ widthMm, lengthMm }))),
  };
}

/** What the operator reports: sheets consumed, good parts per work order and scrap strips. */
export interface CutCounts {
  readonly sheetsConsumed: number;
  readonly parts: readonly { readonly workOrderId: string; readonly quantity: number }[];
  readonly scrapStrips: number;
}

/**
 * How the report differs from the plan; empty when it matches. Release A takes only a cut that
 * went exactly as planned: shortfall and surplus are recorded in a later release.
 */
export function cutReportMismatches(plan: CutPlan, report: CutCounts): string[] {
  const problems: string[] = [];
  if (report.sheetsConsumed !== plan.sheets) problems.push(`${report.sheetsConsumed} sheets consumed, the layout uses ${plan.sheets}`);
  const reported = new Map<string, number>();
  for (const part of report.parts) {
    if (reported.has(part.workOrderId)) problems.push(`work order ${part.workOrderId} is reported twice`);
    reported.set(part.workOrderId, part.quantity);
  }
  for (const { workOrderId, quantity } of plan.workOrders) {
    const got = reported.get(workOrderId);
    if (got === undefined) problems.push(`work order ${workOrderId} is missing: ${quantity} planned`);
    else if (got !== quantity) problems.push(`work order ${workOrderId}: ${got} parts reported, ${quantity} planned`);
  }
  for (const workOrderId of reported.keys()) {
    if (!plan.workOrders.some((planned) => planned.workOrderId === workOrderId)) {
      problems.push(`work order ${workOrderId} is not in this cutting job`);
    }
  }
  if (report.scrapStrips !== plan.scrapStrips.length) {
    problems.push(`${report.scrapStrips} scrap strips reported, the layout leaves ${plan.scrapStrips.length}`);
  }
  return problems;
}
