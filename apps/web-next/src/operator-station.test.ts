import { describe, expect, it } from 'vitest';
import { chosenStation, readSettings, writeSettings } from './operator-station.ts';

const holding = (value: string | null) => () => ({ getItem: () => value });
const station = (code: string) => ({ id: `${code}-id`, code, name: code, inputLocationId: 'in', outputLocationId: 'out', operations: ['cut' as const] });

describe("the operator's remembered station", () => {
  it('reads back the code it stored', () => {
    let stored: string | null = null;
    writeSettings(() => ({ setItem: (_key, value) => void (stored = value) }), { stationCode: 'folding' });
    expect(readSettings(holding(stored))).toEqual({ stationCode: 'folding' });
  });

  it.each([null, '', 'not json', 'null', '[]', '7', '"folding"', '{}', '{"stationCode":7}', '{"stationCode":null}', '{"other":"x"}'])(
    'is no choice when the storage holds %j',
    (value) => {
      expect(readSettings(holding(value))).toEqual({ stationCode: undefined });
    },
  );

  it('is no choice when the storage is unreadable, and a refused write does not fail', () => {
    const denied = () => {
      throw new Error('denied');
    };
    expect(readSettings(denied)).toEqual({ stationCode: undefined });
    expect(() => writeSettings(denied, { stationCode: 'folding' })).not.toThrow();
  });

  it('finds the station by code, and none for an unknown code or no choice', () => {
    const among = [station('folding'), station('guillotine')];
    expect(chosenStation({ stationCode: 'guillotine' }, among)?.id).toBe('guillotine-id');
    expect(chosenStation({ stationCode: 'laser' }, among)).toBeUndefined();
    expect(chosenStation({ stationCode: undefined }, among)).toBeUndefined();
  });
});
