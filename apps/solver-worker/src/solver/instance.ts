import type { SolveInstance } from '@shearpath/planning';
import { SOLVER_UNITS_PER_MM } from '@shearpath/solver-adapter';

// PackingSolver's input for one solve job (ADR 0005): its items and bins CSVs, in the solver's
// units (a tenth of a millimetre), in the instance's item order, which is the order validation
// reads the certificate's item types in.

const units = (mm: number) => {
  const value = Math.round(mm * SOLVER_UNITS_PER_MM);
  if (value !== mm * SOLVER_UNITS_PER_MM) throw new Error(`${mm} mm is finer than the solver's tenth of a millimetre`);
  return value;
};

export function solverFiles(instance: SolveInstance): { items: string; bins: string } {
  // ORIENTED = 1 tells the solver an item may not turn.
  const items = instance.items.map(
    (item, type) => `${type},${units(item.widthMm)},${units(item.lengthMm)},${item.quantity},${item.rotationAllowed ? 0 : 1}`,
  );
  const { widthMm, lengthMm, count } = instance.sheet;
  return {
    items: ['ID,WIDTH,HEIGHT,COPIES,ORIENTED', ...items].join('\n') + '\n',
    bins: ['ID,WIDTH,HEIGHT,COPIES', `0,${units(widthMm)},${units(lengthMm)},${count}`].join('\n') + '\n',
  };
}

/** The solver's arguments: the job's cutting constraints, and limits it enforces itself. */
export function solverArguments(
  instance: SolveInstance,
  paths: { items: string; bins: string; certificate: string },
  limits: { timeLimitSeconds: number; memoryMb: number },
): string[] {
  return [
    ...['--items', paths.items, '--bins', paths.bins, '--certificate', paths.certificate],
    ...['--objective', 'bin-packing', '--number-of-stages', String(instance.stages)],
    ...['--first-stage-orientation', instance.firstCut, '--cut-thickness', String(units(instance.kerfMm))],
    ...['--time-limit', String(limits.timeLimitSeconds), '--memory-limit', String(limits.memoryMb)],
    // Verbosity 1 prints a line per improvement, which the quiet-period stop watches.
    ...['--verbosity-level', '1', '--linear-programming-solver', 'highs'],
  ];
}

/** Expected sheets, known before solving: total part area over the sheet's area (Quiet-Period Stop). */
export function expectedSheets(instance: SolveInstance): number {
  const parts = instance.items.reduce((area, item) => area + item.widthMm * item.lengthMm * item.quantity, 0);
  return parts / (instance.sheet.widthMm * instance.sheet.lengthMm);
}
