import { z } from 'zod';

// Strict validation of one imported order record (Order Import): nothing is guessed or repaired.
// Pure, no I/O.

/** Text as sent: surrounding spaces are an error, not something to trim away (nothing is repaired). */
const Text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => text.trim() === text, { message: 'no leading or trailing spaces' });
const SourceId = Text(64);
/**
 * A number of at most `decimals` decimal places. Lengths stop at 0.1 mm, the solver's integer
 * scale (Dimension Units and Precision); thickness at 0.01 mm, as lots store it. Finer values are
 * rejected, never rounded.
 */
const withPrecision = (schema: z.ZodNumber, decimals: number) => {
  const scale = 10 ** decimals;
  return schema.refine((value) => Math.abs(value * scale - Math.round(value * scale)) < 1e-6, {
    message: `at most ${decimals} decimal place${decimals === 1 ? '' : 's'}`,
    // Only a value that passed its range checks: one bad field reports one error.
    when: (payload) => payload.issues.length === 0,
  });
};
const Length = withPrecision(z.number().positive().max(100_000), 1);

const Line = z.object({
  sourceLineId: SourceId,
  material: Text(100),
  thickness: withPrecision(z.number().positive().max(1000), 2),
  width: Length,
  length: Length,
  unit: z.literal('mm'),
  quantity: z.number().int().positive().max(100_000),
  rotationAllowed: z.boolean(),
});

const Header = z.object({
  sourceOrderId: SourceId,
  sourceRevision: SourceId,
  customer: Text(200),
  items: z.array(z.unknown()).max(1000),
});

/** One order item as imported, with every dimension in millimetres. */
export interface ValidOrderItem {
  /** The line's index in the record's items, as error paths name it (`items[N]`). */
  readonly position: number;
  readonly sourceLineId: string;
  readonly material: string;
  readonly thicknessMm: number;
  readonly widthMm: number;
  readonly lengthMm: number;
  readonly quantity: number;
  readonly rotationAllowed: boolean;
}

export interface ValidOrder {
  readonly sourceOrderId: string;
  readonly sourceRevision: string;
  readonly customer: string;
  readonly items: readonly ValidOrderItem[];
}

/** A field that failed validation; `path` names it within the record, for example `items[1].width`. */
export interface FieldError {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export interface LineRejection {
  readonly index: number;
  readonly sourceLineId?: string;
  readonly errors: FieldError[];
}

export type RecordValidation =
  | { readonly ok: true; readonly order: ValidOrder; readonly rejectedLines: readonly LineRejection[] }
  | { readonly ok: false; readonly errors: FieldError[] };

const valueAt = (input: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<PropertyKey, unknown>)[key] : undefined), input);

const pathText = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((text, key) => (typeof key === 'number' ? `${text}[${key}]` : text ? `${text}.${String(key)}` : String(key)), '');

/** zod's issues as field errors: `required` when the field is absent, otherwise `invalid`. */
function fieldErrors(error: z.ZodError, input: unknown, prefix: readonly PropertyKey[] = []): FieldError[] {
  return error.issues.map((issue) => ({
    path: pathText([...prefix, ...issue.path]),
    code: issue.path.length > 0 && valueAt(input, issue.path) === undefined ? 'required' : 'invalid',
    message: issue.message,
  }));
}

export function validateOrderRecord(record: unknown): RecordValidation {
  const parsed = Header.safeParse(record);
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error, record) };
  const header = parsed.data;

  const items: ValidOrderItem[] = [];
  const rejectedLines: LineRejection[] = [];
  header.items.forEach((item, index) => {
    const line = Line.safeParse(item);
    if (line.success && items.some((kept) => kept.sourceLineId === line.data.sourceLineId)) {
      const id = line.data.sourceLineId;
      rejectedLines.push({
        index,
        sourceLineId: id,
        errors: [
          {
            path: pathText(['items', index, 'sourceLineId']),
            code: 'duplicate-line',
            message: `line ${JSON.stringify(id)} appears more than once in the order`,
          },
        ],
      });
    } else if (line.success) {
      items.push({
        position: index,
        sourceLineId: line.data.sourceLineId,
        material: line.data.material,
        thicknessMm: line.data.thickness,
        widthMm: line.data.width,
        lengthMm: line.data.length,
        quantity: line.data.quantity,
        rotationAllowed: line.data.rotationAllowed,
      });
    } else {
      const sourceLineId = valueAt(item, ['sourceLineId']);
      rejectedLines.push({
        index,
        ...(typeof sourceLineId === 'string' && { sourceLineId }),
        errors: fieldErrors(line.error, item, ['items', index]).map((error) =>
          error.path.endsWith('.unit') && error.code === 'invalid'
            ? {
                ...error,
                code: 'unsupported-unit',
                message: `unit ${JSON.stringify(valueAt(item, ['unit']))} is not supported; send millimetres ("mm")`,
              }
            : error,
        ),
      });
    }
  });

  if (items.length === 0) {
    return {
      ok: false,
      errors: [
        ...rejectedLines.flatMap((line) => line.errors),
        { path: 'items', code: 'no-valid-lines', message: 'the order has no valid lines' },
      ],
    };
  }
  return {
    ok: true,
    order: { sourceOrderId: header.sourceOrderId, sourceRevision: header.sourceRevision, customer: header.customer, items },
    rejectedLines,
  };
}
