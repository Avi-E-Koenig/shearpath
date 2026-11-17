// PackingSolver's rectangle-guillotine certificate (ADR 0005): one row per node of the cut tree.
// Pure, no I/O.

/** Solver lengths are integers: millimetres times this (Dimension Units and Precision, 0.1 mm). */
export const SOLVER_UNITS_PER_MM = 10;

const HEADER = 'PLATE_ID,COPIES,NODE_ID,X,Y,WIDTH,HEIGHT,TYPE,CUT,PARENT';

/**
 * One node of a sheet's cut tree, in solver units. `depth` 0 is the sheet itself, whose `type` is
 * the sheet type. Deeper nodes with `type` >= 0 are placed items of that item type; -1 is waste,
 * -2 a branch that later cuts divide, -3 the residual left at the end.
 */
export interface CertificateNode {
  readonly plate: number;
  readonly copies: number;
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly type: number;
  readonly depth: number;
  readonly parent: number | undefined;
}

export interface Certificate {
  readonly nodes: readonly CertificateNode[];
}

/** The certificate couldn't be read at all; validation never sees it. */
export class CertificateFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateFormatError';
  }
}

const integer = (text: string, column: string, line: number): number => {
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new CertificateFormatError(`line ${line}: ${column} is ${JSON.stringify(text)}, not an integer`);
  return Number(text);
};

export function parseCertificate(csv: string): Certificate {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header !== HEADER) throw new CertificateFormatError(`unexpected header: ${JSON.stringify(header)}`);
  const nodes = rows.map((row, index): CertificateNode => {
    const line = index + 2;
    const cells = row.split(',');
    if (cells.length !== 10) throw new CertificateFormatError(`line ${line}: ${cells.length} columns, expected 10`);
    const [plate, copies, id, x, y, width, height, type, depth, parent] = cells as [
      string, string, string, string, string, string, string, string, string, string,
    ];
    return {
      plate: integer(plate, 'PLATE_ID', line),
      copies: integer(copies, 'COPIES', line),
      id: integer(id, 'NODE_ID', line),
      x: integer(x, 'X', line),
      y: integer(y, 'Y', line),
      width: integer(width, 'WIDTH', line),
      height: integer(height, 'HEIGHT', line),
      type: integer(type, 'TYPE', line),
      depth: integer(depth, 'CUT', line),
      parent: parent === '' ? undefined : integer(parent, 'PARENT', line),
    };
  });
  return { nodes };
}
