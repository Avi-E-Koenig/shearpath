import { z } from 'zod';

// Rows are parsed, not cast (ADR 0018): the shapes the Auth context's statements return.

const IdRow = z.object({ id: z.uuid() });

/** The ids a statement returned, in order. */
export const idsOf = (rows: unknown[]): string[] => z.array(IdRow).parse(rows).map((row) => row.id);

/** The id of the one row a statement returned, if it returned one. */
export const idOf = (rows: unknown[]): string | undefined => idsOf(rows.slice(0, 1))[0];
