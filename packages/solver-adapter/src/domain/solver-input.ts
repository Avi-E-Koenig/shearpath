import { SOLVER_UNITS_PER_MM } from './certificate.ts';
import type { LayoutInstance } from './validate-layout.ts';

// PackingSolver's input for one solve (ADR 0005): its items and bins CSVs and the cutting
// constraints as arguments, in the solver's units (a tenth of a millimetre) and in the instance's
// item order, the order validation reads the certificate's item types in. Pure, no I/O.

/** A layout instance with the cutting profile's cuts, as a live solve is asked it. */
export interface SolverInstance extends LayoutInstance {
  readonly kerfMm: number;
  readonly edgeTrimMm: number;
  readonly firstCut: 'any' | 'vertical' | 'horizontal';
}

const units = (mm: number) => {
  const value = Math.round(mm * SOLVER_UNITS_PER_MM);
  if (value !== mm * SOLVER_UNITS_PER_MM) throw new Error(`${mm} mm is finer than the solver's tenth of a millimetre`);
  return value;
};

/** The items and bins files, and the arguments that carry the profile's cuts. */
export function solverInput(instance: SolverInstance): { items: string; bins: string; args: string[] } {
  // Validation doesn't check kerf gaps or trimmed edges yet, so neither is asked of the solver
  // until it does; Planning refuses such solves before they reach a worker.
  if (instance.kerfMm !== 0 || instance.edgeTrimMm !== 0) throw new Error('kerf and edge trim are not supported until validation checks them');
  // ORIENTED = 1 tells the solver an item may not turn.
  const items = instance.items.map(
    (item, type) => `${type},${units(item.widthMm)},${units(item.lengthMm)},${item.quantity},${item.rotationAllowed ? 0 : 1}`,
  );
  const { widthMm, lengthMm, count } = instance.sheet;
  return {
    items: ['ID,WIDTH,HEIGHT,COPIES,ORIENTED', ...items].join('\n') + '\n',
    bins: ['ID,WIDTH,HEIGHT,COPIES', `0,${units(widthMm)},${units(lengthMm)},${count}`].join('\n') + '\n',
    args: [
      ...['--objective', 'bin-packing', '--number-of-stages', String(instance.stages)],
      ...['--first-stage-orientation', instance.firstCut, '--cut-thickness', '0'],
      // Verbosity 1 prints a row per improvement, which the quiet-period stop watches.
      ...['--verbosity-level', '1', '--linear-programming-solver', 'highs'],
    ],
  };
}

/** Expected sheets, known before solving: total part area over the sheet's area (Quiet-Period Stop). */
export function expectedSheets(instance: LayoutInstance): number {
  const parts = instance.items.reduce((area, item) => area + item.widthMm * item.lengthMm * item.quantity, 0);
  return parts / (instance.sheet.widthMm * instance.sheet.lengthMm);
}
