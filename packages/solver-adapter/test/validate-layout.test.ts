import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Certificate, type CertificateNode, type LayoutInstance, parseCertificate, validateLayout } from '../src/index.ts';

// The Two-Order Guillotine Scenario and PackingSolver's own certificate for it (precomputed/two-order-demo).
const demoCertificate = readFileSync(new URL('../precomputed/two-order-demo/certificate.csv', import.meta.url), 'utf8');
const demo: LayoutInstance = {
  sheet: { widthMm: 1000, lengthMm: 1500, count: 2 },
  items: [
    { id: 'O-101 panel', widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
    { id: 'O-102 blank', widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: true },
  ],
  stages: 3,
  kerfMm: 0,
  edgeTrimMm: 0,
};

/** The demo certificate with some nodes changed, as a broken solver might return it. */
const demoWith = (changes: Record<number, Partial<CertificateNode>>): Certificate => ({
  nodes: parseCertificate(demoCertificate).nodes.map((node) => ({ ...node, ...changes[node.id] })),
});
const problemsOf = (instance: LayoutInstance, certificate: Certificate) => {
  const result = validateLayout(instance, certificate);
  return result.ok ? [] : result.problems;
};

describe('layout validation (ADR 0005)', () => {
  it("accepts PackingSolver's demo layout: 6 panels on sheet 1; 2 panels, 6 blanks and a 1000 × 100 strip on sheet 2", () => {
    const result = validateLayout(demo, parseCertificate(demoCertificate));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const count = (sheet: number, id: string) => result.layout.sheets[sheet]!.placements.filter((p) => p.itemId === id).length;
    expect(result.layout.sheets).toHaveLength(2);
    expect([count(0, 'O-101 panel'), count(0, 'O-102 blank')]).toEqual([6, 0]);
    expect([count(1, 'O-101 panel'), count(1, 'O-102 blank')]).toEqual([2, 6]);
    expect(result.layout.sheets[1]!.placements.find((p) => p.itemId === 'O-102 blank')).toEqual({
      itemId: 'O-102 blank',
      xMm: 0,
      yMm: 500,
      widthMm: 500,
      lengthMm: 300,
      rotated: true,
    });
    expect(result.layout.sheets.map((sheet) => sheet.waste)).toEqual([[], [{ xMm: 0, yMm: 1400, widthMm: 1000, lengthMm: 100 }]]);
  });

  it('refuses a piece of an item type nobody ordered, or of the wrong size', () => {
    expect(problemsOf(demo, demoWith({ 3: { type: 7 } }))).toContain('sheet 1: a piece at (0, 0) has item type 7, which was not ordered');
    expect(problemsOf(demo, demoWith({ 3: { width: 4990 } }))).toContain('sheet 1: O-101 panel at (0, 0) is 499 × 500 mm, ordered 500 × 500 mm');
  });

  it('refuses a rotated piece of an item that must keep its orientation', () => {
    const fixedBlanks = { ...demo, items: [demo.items[0]!, { ...demo.items[1]!, rotationAllowed: false }] };
    expect(problemsOf(fixedBlanks, parseCertificate(demoCertificate))).toContain(
      'sheet 2: O-102 blank at (0, 500) is rotated, but its orientation is fixed',
    );
  });

  it('refuses a piece that leaves the sheet', () => {
    expect(problemsOf(demo, demoWith({ 4: { x: 5500 } }))).toContain('sheet 1: O-101 panel at (550, 0) leaves the 1000 × 1500 mm sheet');
  });

  it('refuses pieces that overlap', () => {
    expect(problemsOf(demo, demoWith({ 4: { x: 2500 } }))).toContain('sheet 1: O-101 panel at (0, 0) and O-101 panel at (250, 0) overlap');
  });

  it('refuses a layout that leaves demand unplaced or places more than ordered: demand is a hard constraint', () => {
    const missingBlank = { nodes: parseCertificate(demoCertificate).nodes.filter((node) => node.id !== 24) };
    expect(problemsOf(demo, missingBlank)).toContain('O-102 blank: 5 placed, 6 ordered');
    expect(problemsOf(demo, demoWith({ 24: { type: 0, width: 5000, height: 5000, y: 10000 } }))).toContain(
      'O-101 panel: 9 placed, 8 ordered',
    );
  });

  it('refuses a layout that uses more sheets than were reserved, counting repeated sheets', () => {
    expect(problemsOf({ ...demo, sheet: { ...demo.sheet, count: 1 } }, parseCertificate(demoCertificate))).toContain(
      '2 sheets used, 1 reserved',
    );
    expect(problemsOf(demo, demoWith({ 0: { copies: 2 } }))).toContain('3 sheets used, 2 reserved');
  });

  it('refuses a cut tree on a sheet of another size', () => {
    expect(problemsOf({ ...demo, sheet: { ...demo.sheet, lengthMm: 1400 } }, parseCertificate(demoCertificate))).toContain(
      'sheet 1: the solver cut a 1000 × 1500 mm sheet, but the sheets are 1000 × 1400 mm',
    );
  });

  it('refuses a layout no guillotine can cut: one cut leaves pieces that are not straight slices', () => {
    // One 100 × 100 mm sheet split into a full-height 50 × 100 slice and a 50 × 50 piece beside it:
    // no single straight cut across the parent produces the second piece.
    const pinwheel = parseCertificate(
      [
        'PLATE_ID,COPIES,NODE_ID,X,Y,WIDTH,HEIGHT,TYPE,CUT,PARENT',
        '0,1,0,0,0,1000,1000,0,0,',
        '0,1,1,0,0,1000,1000,-2,1,0',
        '0,1,2,0,0,500,1000,0,2,1',
        '0,1,3,500,0,500,500,1,2,1',
      ].join('\n'),
    );
    const instance: LayoutInstance = {
      sheet: { widthMm: 100, lengthMm: 100, count: 1 },
      items: [
        { id: 'tall', widthMm: 50, lengthMm: 100, quantity: 1, rotationAllowed: false },
        { id: 'square', widthMm: 50, lengthMm: 50, quantity: 1, rotationAllowed: false },
      ],
      stages: 3,
      kerfMm: 0,
      edgeTrimMm: 0,
    };
    expect(problemsOf(instance, pinwheel)).toEqual(['sheet 1: node 1 is not split by straight cuts: node 3 does not span it']);
  });

  it('refuses a piece outside the node it was cut from', () => {
    expect(problemsOf(demo, demoWith({ 17: { y: 4000 }, 18: { y: 4000 } }))).toContain('sheet 2: node 17 lies outside node 16 it was cut from');
  });

  it("refuses more cutting stages than the cutting profile allows", () => {
    expect(problemsOf({ ...demo, stages: 2 }, parseCertificate(demoCertificate))).toContain(
      'sheet 1: the layout needs 3 cutting stages, the cutting profile allows 2',
    );
  });

  it('refuses a malformed cut tree: a missing parent, or a depth that skips a level', () => {
    expect(problemsOf(demo, demoWith({ 3: { parent: 99 } }))).toContain('sheet 1: node 3 names parent 99, which is not on its sheet');
    expect(problemsOf(demo, demoWith({ 3: { depth: 4 } }))).toContain('sheet 1: node 3 is at depth 4 under node 2 at depth 2');
  });
  it('refuses slices that overlap each other, an offcut lying on a piece included', () => {
    expect(problemsOf(demo, demoWith({ 25: { y: 13000 } }))).toContain('sheet 2: node 22 and node 25, cut from node 12, overlap');
  });

  it('refuses a node whose slices leave part of it unaccounted for, and a branch never cut', () => {
    const lostStrip = { nodes: parseCertificate(demoCertificate).nodes.filter((node) => node.id !== 25) };
    expect(problemsOf(demo, lostStrip)).toContain('sheet 2: the slices of node 12 cover 1400 of its 1500 mm');
    expect(problemsOf(demo, demoWith({ 25: { type: -2 } }))).toContain('sheet 2: node 25 is a branch that is never cut');
  });

  it('refuses a node with no area, such as a zero-width offcut', () => {
    expect(problemsOf(demo, demoWith({ 25: { height: 0 } }))).toContain('sheet 2: node 25 has no area: 1000 × 0 mm');
  });

  it('refuses a sheet with two roots, and two nodes with one id', () => {
    const twoRoots = { nodes: [...parseCertificate(demoCertificate).nodes, { ...parseCertificate(demoCertificate).nodes[0]!, id: 99 }] };
    expect(problemsOf(demo, twoRoots)).toContain('sheet 1: the certificate has 2 sheet nodes for one sheet');
    const twins = { nodes: [...parseCertificate(demoCertificate).nodes, { ...parseCertificate(demoCertificate).nodes[3]!, x: 0 }] };
    expect(problemsOf(demo, twins)).toContain('sheet 1: node 3 appears more than once');
  });

  it('reports an absurd sheet count as a problem instead of laying out that many sheets', () => {
    expect(problemsOf(demo, demoWith({ 0: { copies: 1_000_000_000 } }))).toContain('1000000001 sheets used, 2 reserved');
    expect(problemsOf(demo, demoWith({ 0: { copies: 0 } }))).toContain('sheet 1: the solver used it 0 times');
  });

  it('counts demand per ordered item, even when two items share an id', () => {
    const twoLines = { ...demo, items: [demo.items[0]!, { ...demo.items[1]!, id: 'O-101 panel' }] };
    expect(validateLayout(twoLines, parseCertificate(demoCertificate)).ok).toBe(true);
  });

  it('numbers sheets as laid out, counting repeated ones', () => {
    const repeated = demoWith({ 0: { copies: 2 }, 3: { type: 7 } });
    expect(problemsOf({ ...demo, sheet: { ...demo.sheet, count: 3 } }, repeated)).toContain(
      'sheets 1–2: a piece at (0, 0) has item type 7, which was not ordered',
    );
  });
});

// PackingSolver's own certificates for the demo with a 3 mm kerf, with and without a 10 mm edge trim (test/fixtures).
const fixture = (name: string) => parseCertificate(readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8'));
const kerfAndTrim = fixture('two-order-kerf-3-trim-10.csv');
const kerfOnly = fixture('two-order-kerf-3.csv');
const tenSheets = { ...demo.sheet, count: 10 };
const kerf3: LayoutInstance = { ...demo, sheet: tenSheets, kerfMm: 3 };
const kerf3trim10: LayoutInstance = { ...kerf3, edgeTrimMm: 10 };
const changed = (certificate: Certificate, changes: Record<number, Partial<CertificateNode>>): Certificate => ({
  nodes: certificate.nodes.map((node) => ({ ...node, ...changes[node.id] })),
});

describe('layout validation with kerf and edge trim', () => {
  it("accepts PackingSolver's layout with a 3 mm kerf and a 10 mm trim: pieces a kerf apart, inside the trim", () => {
    const result = validateLayout(kerf3trim10, kerfAndTrim);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.layout.sheets).toHaveLength(4);
    const first = result.layout.sheets[0]!;
    expect(first.placements.slice(0, 2)).toEqual([
      { itemId: 'O-101 panel', xMm: 10, yMm: 10, widthMm: 500, lengthMm: 500, rotated: false },
      { itemId: 'O-101 panel', xMm: 10, yMm: 513, widthMm: 500, lengthMm: 500, rotated: false },
    ]);
    // The left and bottom trim strips are not offcuts; the right and top trims fall to the offcuts beside them.
    expect(first.waste).toEqual([
      { xMm: 513, yMm: 1016, widthMm: 300, lengthMm: 300 },
      { xMm: 816, yMm: 10, widthMm: 184, lengthMm: 1306 },
      { xMm: 10, yMm: 1319, widthMm: 990, lengthMm: 181 },
    ]);
  });

  it("accepts PackingSolver's layout with a 3 mm kerf and no trim", () => {
    expect(problemsOf(kerf3, kerfOnly)).toEqual([]);
  });

  it('refuses slices that are not a kerf apart: touching under a kerf, or apart with none', () => {
    expect(problemsOf(kerf3, parseCertificate(demoCertificate))).toContain(
      'sheet 1: node 2 and node 5, cut from node 1, are 0 mm apart, but the kerf is 3 mm',
    );
    expect(problemsOf({ ...kerf3, kerfMm: 0 }, kerfOnly)).toContain('sheet 1: node 3 and node 4, cut from node 2, are 3 mm apart, but the kerf is 0 mm');
    expect(problemsOf(kerf3, changed(kerfOnly, { 4: { y: 5040 } }))).toContain(
      'sheet 1: node 3 and node 4, cut from node 2, are 4 mm apart, but the kerf is 3 mm',
    );
  });

  it('refuses slices that start inside their parent, or leave more than a kerf after the last', () => {
    expect(problemsOf(kerf3, changed(kerfOnly, { 3: { y: 10 } }))).toContain('sheet 1: the slices of node 2 start 1 mm into it');
    // Node 11 is the strip after the last cut across the sheet: shortened by 3 mm the last cut takes the sliver, by 4 mm it is lost.
    expect(problemsOf(kerf3, changed(kerfOnly, { 11: { height: 1880 } }))).toEqual([]);
    expect(problemsOf(kerf3, changed(kerfOnly, { 11: { height: 1870 } }))).toContain('sheet 1: the slices of node 0 cover 1496 of its 1500 mm');
  });

  it("refuses a layout trimmed otherwise than the cutting profile says", () => {
    expect(problemsOf({ ...kerf3, edgeTrimMm: 0 }, kerfAndTrim)).toContain("sheet 1: the solver trimmed the sheet's edges, but the cutting profile trims none");
    expect(problemsOf({ ...kerf3, edgeTrimMm: 10 }, kerfOnly)).toContain(
      "sheet 1: the solver didn't trim the sheet's edges, but the cutting profile trims 10 mm",
    );
    expect(problemsOf({ ...kerf3, edgeTrimMm: 20 }, kerfAndTrim)).toContain('sheet 1: node 4 is not the sheet trimmed by 20 mm');
  });

  it('refuses a piece in the edge trim, even where the solver writes no trim strip', () => {
    // The right trim lies inside the trimmed sheet node; only validation keeps pieces out of it.
    const intoRightTrim = changed(kerfAndTrim, { 14: { type: 0, x: 9500, width: 500, height: 5000 } });
    expect(problemsOf(kerf3trim10, intoRightTrim)).toContain("sheet 1: O-101 panel at (950, 10) lies in the sheet's 10 mm edge trim");
  });

  it('refuses a trim that is not waste, leaves part of the sheet unaccounted for, or a cut made before the trim', () => {
    expect(problemsOf(kerf3trim10, changed(kerfAndTrim, { 1: { type: 0 } }))).toContain('sheet 1: node 1 is not a trim strip of node 0');
    const lostCorner = { nodes: kerfAndTrim.nodes.filter((node) => node.id !== 1) };
    expect(problemsOf(kerf3trim10, lostCorner)).toContain('sheet 1: the trim of node 0 leaves 100 mm² of it unaccounted for');
    expect(problemsOf(kerf3trim10, changed(kerfAndTrim, { 15: { parent: 0 } }))).toContain(
      'sheet 1: node 15 is cut from node 0, the sheet before its edges are trimmed',
    );
  });
});

describe('certificate parsing', () => {
  it('refuses a file that is not a rectangle-guillotine certificate', () => {
    expect(() => parseCertificate('ID,WIDTH\n0,1')).toThrow('unexpected header: "ID,WIDTH"');
    expect(() => parseCertificate(demoCertificate.replace('0,1,3,0,0,5000', '0,1,3,0,0,5000.5'))).toThrow(
      'line 5: WIDTH is "5000.5", not an integer',
    );
  });

  it('refuses a number too large to hold exactly', () => {
    expect(() => parseCertificate(demoCertificate.replace('0,1,3,0,0,5000', '0,1,3,90071992547409931,0,5000'))).toThrow(
      'line 5: X is "90071992547409931", not an integer',
    );
  });
});
