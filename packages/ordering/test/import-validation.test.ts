import { describe, expect, it } from 'vitest';
import { validateOrderRecord } from '../src/domain/import-validation.ts';

// O-101 from the Two-Order Guillotine Scenario, as the fictional upstream system sends it.
const panelLine = {
  sourceLineId: 'O-101-1',
  material: 'aluminium',
  thickness: 2,
  width: 500,
  length: 500,
  unit: 'mm',
  quantity: 8,
  rotationAllowed: true,
};
/** A copy of `record` without `key`, as an upstream record that leaves a field out. */
const without = <T extends object>(record: T, key: keyof T) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

const o101 = { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [panelLine] };

describe('order record validation (Order Import)', () => {
  it('accepts a valid record, with dimensions normalized to millimetres', () => {
    expect(validateOrderRecord(o101)).toEqual({
      ok: true,
      order: {
        sourceOrderId: 'O-101',
        sourceRevision: '1',
        customer: 'Fictional Fabrication Ltd',
        items: [
          {
            position: 0,
            sourceLineId: 'O-101-1',
            material: 'aluminium',
            thicknessMm: 2,
            widthMm: 500,
            lengthMm: 500,
            quantity: 8,
            rotationAllowed: true,
          },
        ],
      },
      rejectedLines: [],
    });
  });

  it('rejects the whole record when its header is missing or malformed, naming each field', () => {
    expect(validateOrderRecord({ ...without(o101, 'sourceOrderId'), customer: '' })).toEqual({
      ok: false,
      errors: [
        { path: 'sourceOrderId', code: 'required', message: expect.any(String) },
        { path: 'customer', code: 'invalid', message: expect.any(String) },
      ],
    });
    expect(validateOrderRecord('O-101')).toEqual({
      ok: false,
      errors: [{ path: '', code: 'invalid', message: expect.any(String) }],
    });
  });

  it('rejects surrounding spaces instead of trimming them, so stored ids are exactly what upstream sent', () => {
    expect(validateOrderRecord({ ...o101, sourceOrderId: ' O-101 ' })).toEqual({
      ok: false,
      errors: [{ path: 'sourceOrderId', code: 'invalid', message: 'no leading or trailing spaces' }],
    });
  });

  it('keeps each valid line at its position in the record, as error paths count it', () => {
    const result = validateOrderRecord({ ...o101, items: [{ ...panelLine, quantity: 0 }, { ...panelLine, sourceLineId: 'O-101-2' }] });
    expect(result.ok && result.order.items.map((item) => [item.position, item.sourceLineId])).toEqual([[1, 'O-101-2']]);
  });

  it('rejects an invalid line on its own, with its errors, and lets the valid lines proceed', () => {
    const result = validateOrderRecord({
      ...o101,
      items: [panelLine, { ...without(panelLine, 'rotationAllowed'), sourceLineId: 'O-101-2', quantity: 0 }],
    });
    expect(result).toMatchObject({ ok: true, order: { items: [{ sourceLineId: 'O-101-1' }] } });
    expect(result.ok && result.rejectedLines).toEqual([
      {
        index: 1,
        sourceLineId: 'O-101-2',
        errors: [
          { path: 'items[1].quantity', code: 'invalid', message: expect.any(String) },
          { path: 'items[1].rotationAllowed', code: 'required', message: expect.any(String) },
        ],
      },
    ]);
  });

  it('never infers a unit: a missing one is required, any but millimetres is unsupported', () => {
    const result = validateOrderRecord({
      ...o101,
      items: [panelLine, without(panelLine, 'unit'), { ...panelLine, sourceLineId: 'O-101-3', unit: 'in' }],
    });
    expect(result.ok && result.rejectedLines.map((line) => line.errors)).toEqual([
      [{ path: 'items[1].unit', code: 'required', message: expect.any(String) }],
      [{ path: 'items[2].unit', code: 'unsupported-unit', message: 'unit "in" is not supported; send millimetres ("mm")' }],
    ]);
  });

  it('rejects lengths finer than 0.1 mm and thicknesses finer than 0.01 mm instead of rounding them', () => {
    const result = validateOrderRecord({
      ...o101,
      items: [
        { ...panelLine, width: 500.5, thickness: 1.25 },
        { ...panelLine, sourceLineId: 'O-101-2', length: 500.05, thickness: 1.255 },
      ],
    });
    expect(result).toMatchObject({ ok: true, order: { items: [{ widthMm: 500.5, thicknessMm: 1.25 }] } });
    expect(result.ok && result.rejectedLines.map((line) => line.errors.map((error) => `${error.path} ${error.code}`))).toEqual([
      ['items[1].thickness invalid', 'items[1].length invalid'],
    ]);
  });

  it('reports one error for a field that is both out of range and too precise', () => {
    const result = validateOrderRecord({ ...o101, items: [panelLine, { ...panelLine, sourceLineId: 'O-101-2', width: -0.05, thickness: 2000.005 }] });
    const errors = result.ok ? result.rejectedLines.flatMap((line) => line.errors) : [];
    expect(errors.map((error) => error.path)).toEqual(['items[1].thickness', 'items[1].width']);
    expect(errors.every((error) => !error.message.includes('decimal place'))).toBe(true);
  });

  it('rejects every line that repeats a source line id within the order, keeping the first', () => {
    const result = validateOrderRecord({ ...o101, items: [panelLine, { ...panelLine, quantity: 2 }] });
    expect(result).toMatchObject({ ok: true, order: { items: [{ quantity: 8 }] } });
    expect(result.ok && result.rejectedLines).toEqual([
      {
        index: 1,
        sourceLineId: 'O-101-1',
        errors: [{ path: 'items[1].sourceLineId', code: 'duplicate-line', message: 'line "O-101-1" appears more than once in the order' }],
      },
    ]);
  });

  it('rejects a record with no valid lines: such an order could never be accepted', () => {
    expect(validateOrderRecord({ ...o101, items: [{ ...panelLine, width: -500 }] })).toEqual({
      ok: false,
      errors: [
        { path: 'items[0].width', code: 'invalid', message: expect.any(String) },
        { path: 'items', code: 'no-valid-lines', message: 'the order has no valid lines' },
      ],
    });
    expect(validateOrderRecord({ ...o101, items: [] })).toEqual({
      ok: false,
      errors: [{ path: 'items', code: 'no-valid-lines', message: 'the order has no valid lines' }],
    });
  });
});
