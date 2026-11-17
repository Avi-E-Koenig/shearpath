import { type Certificate, type CertificateNode, SOLVER_UNITS_PER_MM } from './certificate.ts';

// The independent check of a solver layout (ADR 0005): nothing the solver says is trusted until
// this passes. Pure, no I/O.

export interface LayoutItem {
  /** The caller's id for the item; its index in `items` is the solver's item type. */
  readonly id: string;
  readonly widthMm: number;
  readonly lengthMm: number;
  readonly quantity: number;
  readonly rotationAllowed: boolean;
}

/** What was asked of the solver: the sheets, the demand, and the cutting profile's stage count. */
export interface LayoutInstance {
  readonly sheet: { readonly widthMm: number; readonly lengthMm: number; readonly count: number };
  readonly items: readonly LayoutItem[];
  readonly stages: number;
}

export interface Rectangle {
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly lengthMm: number;
}

export interface Placement extends Rectangle {
  readonly itemId: string;
  /** Placed with its width along the sheet's length. */
  readonly rotated: boolean;
}

export interface LayoutSheet {
  readonly placements: readonly Placement[];
  /** Offcuts the solver left: the planner decides which are remnants and which scrap. */
  readonly waste: readonly Rectangle[];
}

export interface Layout {
  readonly sheets: readonly LayoutSheet[];
}

export type LayoutValidation = { readonly ok: true; readonly layout: Layout } | { readonly ok: false; readonly problems: readonly string[] };

const mm = (units: number) => units / SOLVER_UNITS_PER_MM;
const rectangle = (node: CertificateNode): Rectangle => ({
  xMm: mm(node.x),
  yMm: mm(node.y),
  widthMm: mm(node.width),
  lengthMm: mm(node.height),
});

const within = (inner: CertificateNode, outer: CertificateNode) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const spansHeight = (child: CertificateNode, parent: CertificateNode) => child.y === parent.y && child.height === parent.height;
const spansWidth = (child: CertificateNode, parent: CertificateNode) => child.x === parent.x && child.width === parent.width;
const disjoint = (a: CertificateNode, b: CertificateNode) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/**
 * The guillotine rule on one sheet's cut tree: one sheet node of the size ordered; unique node ids;
 * every node hangs under a parent one level up and lies inside it; each node's children are the
 * disjoint slices of straight cuts right across it, all in one direction, covering it whole, so no
 * material goes unaccounted for; no branch is left uncut; and no branch is deeper than the profile's
 * stages.
 */
function cutTreeProblems(instance: LayoutInstance, nodes: readonly CertificateNode[]): string[] {
  const problems: string[] = [];
  const roots = nodes.filter((node) => node.depth === 0);
  if (roots.length !== 1) return [`the certificate has ${roots.length} sheet nodes for one sheet`];
  const root = roots[0]!;
  const { widthMm, lengthMm } = instance.sheet;
  if (mm(root.width) !== widthMm || mm(root.height) !== lengthMm) {
    problems.push(`the solver cut a ${size(mm(root.width), mm(root.height))} sheet, but the sheets are ${size(widthMm, lengthMm)}`);
  }

  const byId = new Map<number, CertificateNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) problems.push(`node ${node.id} appears more than once`);
    if (node.width <= 0 || node.height <= 0) problems.push(`node ${node.id} has no area: ${size(mm(node.width), mm(node.height))}`);
    byId.set(node.id, node);
  }
  if (problems.length > 0) return problems;

  const children = new Map<number, CertificateNode[]>();
  for (const node of nodes) {
    if (node.depth === 0) continue;
    const parent = node.parent === undefined ? undefined : byId.get(node.parent);
    if (!parent) {
      problems.push(`node ${node.id} names parent ${node.parent}, which is not on its sheet`);
      continue;
    }
    if (node.depth !== parent.depth + 1) {
      problems.push(`node ${node.id} is at depth ${node.depth} under node ${parent.id} at depth ${parent.depth}`);
    }
    if (!within(node, parent)) problems.push(`node ${node.id} lies outside node ${parent.id} it was cut from`);
    const siblings = children.get(parent.id);
    if (siblings) siblings.push(node);
    else children.set(parent.id, [node]);
  }

  for (const node of nodes) {
    if (node.type === -2 && !children.has(node.id)) problems.push(`node ${node.id} is a branch that is never cut`);
  }

  for (const [parentId, slices] of children) {
    const parent = byId.get(parentId)!;
    for (const [i, a] of slices.entries()) {
      for (const b of slices.slice(i + 1)) {
        if (!disjoint(a, b)) problems.push(`node ${a.id} and node ${b.id}, cut from node ${parent.id}, overlap`);
      }
    }
    const vertical = slices.every((child) => spansHeight(child, parent));
    if (!vertical && !slices.every((child) => spansWidth(child, parent))) {
      // The direction of the first child that is a slice one way only; the first child not cut that way breaks the rule.
      const oneWay = slices.find((child) => spansHeight(child, parent) !== spansWidth(child, parent));
      const spans = oneWay && spansHeight(oneWay, parent) ? spansHeight : spansWidth;
      const offender = slices.find((child) => !spans(child, parent))!;
      problems.push(`node ${parent.id} is not split by straight cuts: node ${offender.id} does not span it`);
      continue;
    }
    // Disjoint slices right across the parent cover it whole exactly when their widths add up.
    const covered = slices.reduce((sum, child) => sum + (vertical ? child.width : child.height), 0);
    const whole = vertical ? parent.width : parent.height;
    if (covered !== whole) problems.push(`the slices of node ${parent.id} cover ${mm(covered)} of its ${mm(whole)} mm`);
  }

  const depth = Math.max(...nodes.map((node) => node.depth));
  if (depth > instance.stages) {
    problems.push(`the layout needs ${depth} cutting stages, the cutting profile allows ${instance.stages}`);
  }
  return problems;
}

const size = (width: number, length: number) => `${width} × ${length} mm`;
const overlap = (a: Rectangle, b: Rectangle) =>
  a.xMm < b.xMm + b.widthMm && b.xMm < a.xMm + a.widthMm && a.yMm < b.yMm + b.lengthMm && b.yMm < a.yMm + a.lengthMm;
const at = (rect: Rectangle) => `(${rect.xMm}, ${rect.yMm})`;

/** One sheet pattern of the certificate: its nodes, and how many sheets are cut that way. */
interface Plate {
  readonly nodes: CertificateNode[];
  readonly copies: number;
}

export function validateLayout(instance: LayoutInstance, certificate: Certificate): LayoutValidation {
  const problems: string[] = [];
  const { sheet } = instance;

  const plates = new Map<number, Plate>();
  for (const node of certificate.nodes) {
    const plate = plates.get(node.plate);
    if (plate) plate.nodes.push(node);
    else plates.set(node.plate, { nodes: [node], copies: node.copies });
  }

  const sheets: LayoutSheet[] = [];
  const placed = instance.items.map(() => 0);
  let used = 0;
  for (const plate of plates.values()) {
    const copies = plate.nodes.find((node) => node.depth === 0)?.copies ?? plate.copies;
    const where = copies > 1 ? `sheets ${used + 1}–${used + copies}` : `sheet ${used + 1}`;
    used += Math.max(copies, 0);
    if (copies < 1) {
      problems.push(`${where}: the solver used it ${copies} times`);
      continue;
    }
    problems.push(...cutTreeProblems(instance, plate.nodes).map((problem) => `${where}: ${problem}`));

    const placements: Placement[] = [];
    for (const node of plate.nodes.filter((candidate) => candidate.depth > 0 && candidate.type >= 0)) {
      const rect = rectangle(node);
      const item = instance.items[node.type];
      if (!item) {
        problems.push(`${where}: a piece at ${at(rect)} has item type ${node.type}, which was not ordered`);
        continue;
      }
      placed[node.type]! += copies;
      const asOrdered = rect.widthMm === item.widthMm && rect.lengthMm === item.lengthMm;
      const rotated = !asOrdered && rect.widthMm === item.lengthMm && rect.lengthMm === item.widthMm;
      if (!asOrdered && !rotated) {
        problems.push(
          `${where}: ${item.id} at ${at(rect)} is ${size(rect.widthMm, rect.lengthMm)}, ordered ${size(item.widthMm, item.lengthMm)}`,
        );
      } else if (rotated && !item.rotationAllowed) {
        problems.push(`${where}: ${item.id} at ${at(rect)} is rotated, but its orientation is fixed`);
      }
      if (rect.xMm < 0 || rect.yMm < 0 || rect.xMm + rect.widthMm > sheet.widthMm || rect.yMm + rect.lengthMm > sheet.lengthMm) {
        problems.push(`${where}: ${item.id} at ${at(rect)} leaves the ${size(sheet.widthMm, sheet.lengthMm)} sheet`);
      }
      placements.push({ itemId: item.id, ...rect, rotated });
    }
    for (const [i, a] of placements.entries()) {
      for (const b of placements.slice(i + 1)) {
        if (overlap(a, b)) problems.push(`${where}: ${a.itemId} at ${at(a)} and ${b.itemId} at ${at(b)} overlap`);
      }
    }
    // Only a believable count is laid out; an absurd one is reported below, never allocated.
    if (copies <= sheet.count) {
      const waste = plate.nodes.filter((node) => node.depth > 0 && (node.type === -1 || node.type === -3)).map(rectangle);
      for (let copy = 0; copy < copies; copy += 1) sheets.push({ placements, waste });
    }
  }

  for (const [index, item] of instance.items.entries()) {
    if (placed[index] !== item.quantity) problems.push(`${item.id}: ${placed[index]} placed, ${item.quantity} ordered`);
  }
  if (used > sheet.count) problems.push(`${used} sheets used, ${sheet.count} reserved`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, layout: { sheets } };
}
