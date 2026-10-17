import { describe, expect, it } from 'vitest';
import { json, sql } from '../src/sql.ts';

describe('the sql tag (ADR 0018)', () => {
  it('turns every interpolated value into a numbered parameter', () => {
    const id = "x'; drop table platform.workspace; --";
    expect(sql`select * from t where a = ${id} and b > ${3}`).toEqual({
      text: 'select * from t where a = $1 and b > $2',
      values: [id, 3],
    });
  });

  it('leaves a statement without values untouched', () => {
    expect(sql`select 1`).toEqual({ text: 'select 1', values: [] });
  });

  it('numbers a value at the very start or end of the template', () => {
    expect(sql`${1}${2}`).toEqual({ text: '$1$2', values: [1, 2] });
  });

  it('serializes jsonb values, arrays included, as JSON text', () => {
    expect(json([1, { a: 'b' }])).toBe('[1,{"a":"b"}]');
  });

  it('serializes undefined as JSON null, not as a missing value', () => {
    expect(json(undefined)).toBe('null');
  });
});
