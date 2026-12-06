import { SOLVER_UNITS_PER_MM } from './certificate.ts';
import type { LayoutInstance } from './validate-layout.ts';

// PackingSolver's input for one solve (ADR 0005): its items and bins CSVs and the cutting
// constraints as arguments, in the solver's units (a tenth of a millimetre) and in the instance's
// item order, the order validation reads the certificate's item types in. Pure, no I/O.

/** A layout instance with the cutting profile's first cut, as a live solve is asked it. */
export interface SolverInstance extends LayoutInstance {
  readonly firstCut: 'any' | 'vertical' | 'horizontal';
}

/** Whether a length is a whole number of the solver's units, a tenth of a millimetre. */
export const inSolverUnits = (mm: number) => Math.round(mm * SOLVER_UNITS_PER_MM) === mm * SOLVER_UNITS_PER_MM;

const units = (mm: number) => {
  const value = Math.round(mm * SOLVER_UNITS_PER_MM);
  if (!inSolverUnits(mm)) throw new Error(`${mm} mm is finer than the solver's tenth of a millimetre`);
  return value;
};

/** The items and bins files, and the arguments that carry the profile's cuts. */
export function solverInput(instance: SolverInstance): { items: string; bins: string; args: string[] } {
  // ORIENTED = 1 tells the solver an item may not turn.
  const items = instance.items.map(
    (item, type) => `${type},${units(item.widthMm)},${units(item.lengthMm)},${item.quantity},${item.rotationAllowed ? 0 : 1}`,
  );
  const { widthMm, lengthMm, count } = instance.sheet;
  // The same trim on every edge, in the solver's trim columns: it writes the trim into the cut tree
  // as validation expects it (validate-layout.ts), the kerf of the trim cut inside the trim.
  const trim = units(instance.edgeTrimMm);
  return {
    items: ['ID,WIDTH,HEIGHT,COPIES,ORIENTED', ...items].join('\n') + '\n',
    bins:
      ['ID,WIDTH,HEIGHT,COPIES,BOTTOM_TRIM,TOP_TRIM,LEFT_TRIM,RIGHT_TRIM', `0,${units(widthMm)},${units(lengthMm)},${count},${trim},${trim},${trim},${trim}`].join('\n') +
      '\n',
    args: [
      ...['--objective', 'bin-packing', '--number-of-stages', String(instance.stages)],
      ...['--first-stage-orientation', instance.firstCut, '--cut-thickness', String(units(instance.kerfMm))],
      // Verbosity 1 prints a row per improvement, which the quiet-period stop watches.
      ...['--verbosity-level', '1', '--linear-programming-solver', 'highs'],
    ],
  };
}

/** Expected sheets, known before solving: total part area over the trimmed sheet's area (Quiet-Period Stop). */
export function expectedSheets(instance: LayoutInstance): number {
  const parts = instance.items.reduce((area, item) => area + item.widthMm * item.lengthMm * item.quantity, 0);
  const trim = 2 * instance.edgeTrimMm;
  return parts / ((instance.sheet.widthMm - trim) * (instance.sheet.lengthMm - trim));
}
