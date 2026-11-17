import { describe, expect, it } from 'vitest';
import { freeSheets, reservationRefusal } from '../src/domain/free-quantity.ts';

describe('free quantity (Reservation)', () => {
  it('is what the lot holds minus what is reserved', () => {
    expect(freeSheets({ onHand: 10, reserved: 2 })).toBe(8);
  });

  it('allows a reservation up to the free quantity, and refuses one sheet more', () => {
    expect(reservationRefusal({ onHand: 10, reserved: 9 }, 1)).toBeUndefined();
    expect(reservationRefusal({ onHand: 10, reserved: 9 }, 2)).toEqual({
      status: 409,
      code: 'insufficient-free-stock',
      detail: 'asked for 2 sheets, but only 1 is free',
    });
  });
});
