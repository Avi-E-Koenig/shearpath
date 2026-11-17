import { readFileSync } from 'node:fs';
import { type Certificate, parseCertificate } from './certificate.ts';
import type { LayoutInstance } from './validate-layout.ts';

// Layouts PackingSolver computed ahead of time (ADR 0009): the demo shows one without waiting for
// a live solve. Each is still validated like a live result before anyone may release it.

/** A cutting profile's cut allowances; precomputed layouts exist only for the demo's zero cuts. */
export interface CutAllowances {
  readonly kerfMm: number;
  readonly edgeTrimMm: number;
}

interface Pinned {
  readonly solverCommit: string;
  readonly sheet: { readonly widthMm: number; readonly lengthMm: number };
  readonly stages: number;
  /** In the solver's item type order. */
  readonly items: readonly { readonly widthMm: number; readonly lengthMm: number; readonly quantity: number }[];
  readonly certificate: Certificate;
}

const read = (name: string) => readFileSync(new URL(`../../precomputed/${name}`, import.meta.url), 'utf8');

/** The Two-Order Guillotine Scenario: O-101's 8 panels and O-102's 6 blanks on 1000 × 1500 sheets. */
const twoOrderDemo: Pinned = {
  solverCommit: '43e3071eb34a06451f9823452b581f77d537359e',
  sheet: { widthMm: 1000, lengthMm: 1500 },
  stages: 3,
  items: [
    { widthMm: 500, lengthMm: 500, quantity: 8 },
    { widthMm: 300, lengthMm: 500, quantity: 6 },
  ],
  certificate: parseCertificate(read('two-order-demo/certificate.csv')),
};

/**
 * The pinned layout for exactly this job, or undefined. A job matches when its sheet, stages and
 * cuts are the pinned ones and its demand is the same, in any order and either orientation. Whether
 * the job's items may turn as the pinned pieces do is left to validation. The certificate's item
 * types are renumbered into the job's order.
 */
export function precomputedLayout(
  job: LayoutInstance,
  cuts: CutAllowances,
): { readonly solverCommit: string; readonly certificate: Certificate } | undefined {
  const pinned = twoOrderDemo;
  if (cuts.kerfMm !== 0 || cuts.edgeTrimMm !== 0 || job.stages !== pinned.stages) return undefined;
  if (job.sheet.widthMm !== pinned.sheet.widthMm || job.sheet.lengthMm !== pinned.sheet.lengthMm) return undefined;
  if (job.items.length !== pinned.items.length) return undefined;

  const jobType = new Map<number, number>();
  for (const [type, wanted] of pinned.items.entries()) {
    const index = job.items.findIndex(
      (item, i) =>
        ![...jobType.values()].includes(i) &&
        item.quantity === wanted.quantity &&
        ((item.widthMm === wanted.widthMm && item.lengthMm === wanted.lengthMm) ||
          (item.widthMm === wanted.lengthMm && item.lengthMm === wanted.widthMm)),
    );
    if (index === -1) return undefined;
    jobType.set(type, index);
  }
  return {
    solverCommit: pinned.solverCommit,
    certificate: {
      nodes: pinned.certificate.nodes.map((node) =>
        node.depth > 0 && node.type >= 0 ? { ...node, type: jobType.get(node.type)! } : node,
      ),
    },
  };
}
