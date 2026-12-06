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

/** What was asked of the solver: the sheets, the demand, and the cutting profile's stages and cuts. */
export interface LayoutInstance {
  readonly sheet: { readonly widthMm: number; readonly lengthMm: number; readonly count: number };
  readonly items: readonly LayoutItem[];
  readonly stages: number;
  /** The material each cut takes: the gap between the slices it separates. */
  readonly kerfMm: number;
  /** Trimmed off every edge of the sheet: no piece lies within it. It includes the trim cut's kerf. */
  readonly edgeTrimMm: number;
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
  /**
   * The sheet's waste: first a scrap strip for each trimmed edge, then the offcuts the solver left,
   * shrunk by the trim beside them. The planner decides which offcuts are remnants and which scrap.
   * The kerf is dust: it is in no strip.
   */
  readonly waste: readonly Rectangle[];
}

export interface Layout {
  readonly sheets: readonly LayoutSheet[];
}

export type LayoutValidation = { readonly ok: true; readonly layout: Layout } | { readonly ok: false; readonly problems: readonly string[] };

/** A rectangle in the solver's units, as the certificate gives it. */
type Box = Pick<CertificateNode, 'x' | 'y' | 'width' | 'height'>;

const mm = (value: number) => value / SOLVER_UNITS_PER_MM;
const units = (millimetres: number) => Math.round(millimetres * SOLVER_UNITS_PER_MM);
const rectangle = (node: Box): Rectangle => ({
  xMm: mm(node.x),
  yMm: mm(node.y),
  widthMm: mm(node.width),
  lengthMm: mm(node.height),
});

const within = (inner: Box, outer: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const spansHeight = (child: CertificateNode, parent: CertificateNode) => child.y === parent.y && child.height === parent.height;
const spansWidth = (child: CertificateNode, parent: CertificateNode) => child.x === parent.x && child.width === parent.width;
const disjoint = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/**
 * The edge trim on one sheet's cut tree, as PackingSolver writes it: the sheet node's children are
 * the left and bottom trim strips (waste at depth -1) and one trimmed sheet node at depth 0, from
 * the trim to the sheet's far edges, where the right and top trims fall to the cuts inside it. They
 * tile the sheet. Returns the node the cuts start from: the trimmed sheet, or the sheet untrimmed.
 */
function trimProblems(instance: LayoutInstance, root: CertificateNode, nodes: readonly CertificateNode[]) {
  const problems: string[] = [];
  const trim = units(instance.edgeTrimMm);
  const trimmed = nodes.filter((node) => node.depth === 0 && node !== root);
  const strips = nodes.filter((node) => node.depth < 0);
  if (trim === 0) {
    if (trimmed.length > 0 || strips.length > 0) problems.push("the solver trimmed the sheet's edges, but the cutting profile trims none");
    return { problems, top: root };
  }
  if (trimmed.length === 0) return { problems: [`the solver didn't trim the sheet's edges, but the cutting profile trims ${instance.edgeTrimMm} mm`], top: root };
  if (trimmed.length > 1) return { problems: [`the certificate has ${trimmed.length} trimmed sheet nodes for one sheet`], top: root };
  const top = trimmed[0]!;
  if (top.parent !== root.id || top.x !== root.x + trim || top.y !== root.y + trim || top.x + top.width !== root.x + root.width || top.y + top.height !== root.y + root.height) {
    problems.push(`node ${top.id} is not the sheet trimmed by ${instance.edgeTrimMm} mm`);
  }
  for (const strip of strips) {
    if (strip.parent !== root.id || strip.depth !== -1 || strip.type !== -1) problems.push(`node ${strip.id} is not a trim strip of node ${root.id}`);
    else if (!within(strip, root)) problems.push(`node ${strip.id} lies outside node ${root.id} it was cut from`);
  }
  const pieces = [top, ...strips];
  for (const [i, a] of pieces.entries()) {
    for (const b of pieces.slice(i + 1)) {
      if (!disjoint(a, b)) problems.push(`node ${a.id} and node ${b.id}, cut from node ${root.id}, overlap`);
    }
  }
  // Disjoint pieces inside the sheet tile it exactly when their areas add up.
  const area = pieces.reduce((sum, piece) => sum + piece.width * piece.height, 0);
  if (problems.length === 0 && area !== root.width * root.height) {
    problems.push(`the trim of node ${root.id} leaves ${mm(mm(root.width * root.height - area))} mm² of it unaccounted for`);
  }
  return { problems, top };
}

/**
 * The guillotine rule on one sheet's cut tree: one sheet node of the size ordered, trimmed as the
 * profile says; unique node ids; every node hangs under a parent one level up and lies inside it;
 * each node's children are the disjoint slices of straight cuts right across it, all in one
 * direction, each a kerf apart, from one side of it to the other, so no material goes unaccounted
 * for (only a sliver no wider than the kerf may follow the last slice: the last cut takes it); no
 * branch is left uncut; and no branch is deeper than the profile's stages.
 */
function cutTreeProblems(instance: LayoutInstance, nodes: readonly CertificateNode[]): string[] {
  const problems: string[] = [];
  const roots = nodes.filter((node) => node.depth === 0 && node.parent === undefined);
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

  const trim = trimProblems(instance, root, nodes);
  if (trim.problems.length > 0) return [...problems, ...trim.problems];
  const { top } = trim;

  const children = new Map<number, CertificateNode[]>();
  for (const node of nodes) {
    if (node.depth <= 0) continue;
    const parent = node.parent === undefined ? undefined : byId.get(node.parent);
    if (!parent) {
      problems.push(`node ${node.id} names parent ${node.parent}, which is not on its sheet`);
      continue;
    }
    if (parent.depth === 0 && parent !== top) {
      problems.push(`node ${node.id} is cut from node ${parent.id}, the sheet before its edges are trimmed`);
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

  const kerf = units(instance.kerfMm);
  for (const [parentId, slices] of children) {
    const parent = byId.get(parentId)!;
    let overlapping = false;
    for (const [i, a] of slices.entries()) {
      for (const b of slices.slice(i + 1)) {
        if (!disjoint(a, b)) {
          problems.push(`node ${a.id} and node ${b.id}, cut from node ${parent.id}, overlap`);
          overlapping = true;
        }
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
    if (overlapping) continue;
    // Across the cuts: each slice starts where the cut before it ended, a kerf after the slice before.
    const start = (node: CertificateNode) => (vertical ? node.x : node.y);
    const extent = (node: CertificateNode) => (vertical ? node.width : node.height);
    const ordered = [...slices].sort((a, b) => start(a) - start(b));
    if (start(ordered[0]!) !== start(parent)) {
      problems.push(`the slices of node ${parent.id} start ${mm(start(ordered[0]!) - start(parent))} mm into it`);
    }
    for (const [i, b] of ordered.slice(1).entries()) {
      const a = ordered[i]!;
      const gap = start(b) - (start(a) + extent(a));
      if (gap !== kerf) {
        problems.push(`node ${a.id} and node ${b.id}, cut from node ${parent.id}, are ${mm(gap)} mm apart, but the kerf is ${instance.kerfMm} mm`);
      }
    }
    const last = ordered.at(-1)!;
    const covered = start(last) + extent(last) - start(parent);
    const whole = extent(parent);
    if (whole - covered > kerf) problems.push(`the slices of node ${parent.id} cover ${mm(covered)} of its ${mm(whole)} mm`);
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

/**
 * Whether the first cuts across the trimmed sheet run along its length: its first slices span its
 * height. A single slice that spans both ways decides nothing; it counts as vertical.
 */
function firstCutVertical(nodes: readonly CertificateNode[]): boolean {
  const slices = nodes.filter((node) => node.depth === 1);
  const parent = nodes.find((node) => node.id === slices[0]?.parent);
  if (!parent) return true;
  return slices.every((slice) => spansHeight(slice, parent)) || !slices.every((slice) => spansWidth(slice, parent));
}

/**
 * The scrap strip of each trimmed edge (Scrap Record Shape), in the solver's units. The strips don't
 * overlap at the corners: the trims along the first cuts run the sheet's full length, the other two
 * run between them.
 */
function trimStrips(sheet: Box, trim: number, vertical: boolean): Box[] {
  if (trim === 0) return [];
  const { x, y, width, height } = sheet;
  if (vertical) {
    return [
      { x, y, width: trim, height },
      { x: x + width - trim, y, width: trim, height },
      { x: x + trim, y, width: width - 2 * trim, height: trim },
      { x: x + trim, y: y + height - trim, width: width - 2 * trim, height: trim },
    ];
  }
  return [
    { x, y, width, height: trim },
    { x, y: y + height - trim, width, height: trim },
    { x, y: y + trim, width: trim, height: height - 2 * trim },
    { x: x + width - trim, y: y + trim, width: trim, height: height - 2 * trim },
  ];
}

/** That the trim strips and the trimmed sheet tile the sheet: inside it, disjoint, and with no area left over. */
function tilingProblems(sheet: Box, strips: readonly Box[], trimmed: Box): string[] {
  const pieces = [...strips, trimmed];
  if (pieces.some((piece) => piece.width <= 0 || piece.height <= 0 || !within(piece, sheet))) {
    return ["the edge trim strips don't fit the sheet"];
  }
  const overlapping = pieces.some((a, i) => pieces.slice(i + 1).some((b) => !disjoint(a, b)));
  const area = pieces.reduce((sum, piece) => sum + piece.width * piece.height, 0);
  return overlapping || area !== sheet.width * sheet.height ? ["the edge trim strips and the trimmed sheet don't tile the sheet"] : [];
}

/** The part of a box inside another, or undefined when they don't overlap. */
function clip(box: Box, to: Box): Box | undefined {
  const x = Math.max(box.x, to.x);
  const y = Math.max(box.y, to.y);
  const width = Math.min(box.x + box.width, to.x + to.width) - x;
  const height = Math.min(box.y + box.height, to.y + to.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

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

  // The sheet and its trimmed inside, in the solver's units: they are integers, so nothing rounds.
  const whole: Box = { x: 0, y: 0, width: units(sheet.widthMm), height: units(sheet.lengthMm) };
  const trim = units(instance.edgeTrimMm);
  const inside: Box = { x: trim, y: trim, width: whole.width - 2 * trim, height: whole.height - 2 * trim };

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
    const strips = trimStrips(whole, trim, firstCutVertical(plate.nodes));
    if (trim > 0) problems.push(...tilingProblems(whole, strips, inside).map((problem) => `${where}: ${problem}`));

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
      if (!within(node, whole)) {
        problems.push(`${where}: ${item.id} at ${at(rect)} leaves the ${size(sheet.widthMm, sheet.lengthMm)} sheet`);
      } else if (!within(node, inside)) {
        problems.push(`${where}: ${item.id} at ${at(rect)} lies in the sheet's ${instance.edgeTrimMm} mm edge trim`);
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
      // The solver's offcuts reach into the right and top trims: each trim is a strip of its own.
      const offcuts = plate.nodes.filter((node) => node.depth > 0 && (node.type === -1 || node.type === -3)).flatMap((node) => clip(node, inside) ?? []);
      const waste = [...strips, ...offcuts].map(rectangle);
      for (let copy = 0; copy < copies; copy += 1) sheets.push({ placements, waste });
    }
  }

  for (const [index, item] of instance.items.entries()) {
    if (placed[index] !== item.quantity) problems.push(`${item.id}: ${placed[index]} placed, ${item.quantity} ordered`);
  }
  if (used > sheet.count) problems.push(`${used} sheets used, ${sheet.count} reserved`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, layout: { sheets } };
}
