/** A statement and its bound values, as node-postgres takes them. */
export interface SqlQuery {
  readonly text: string;
  readonly values: readonly unknown[];
}

/**
 * Parameterized by construction (ADR 0018): every interpolated value becomes a bound parameter,
 * `$1`, `$2`, ..., so no value is ever spliced into the SQL text. Identifiers and SQL fragments
 * can't be interpolated; write them in the template.
 *
 *     tx.query(sql`select id from platform.workspace where id = ${workspaceId}`)
 */
export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlQuery {
  const text = strings.reduce((out, part, i) => `${out}$${i}${part}`);
  return { text, values };
}

/**
 * A value for a jsonb parameter; write `${json(value)}::jsonb` in the template. node-postgres
 * would turn a JavaScript array into a PostgreSQL array, so jsonb values are serialized here.
 * `undefined` becomes JSON `null`: `JSON.stringify(undefined)` is not a string at all, and would
 * reach the database as SQL NULL.
 */
export const json = (value: unknown): string => JSON.stringify(value ?? null);
