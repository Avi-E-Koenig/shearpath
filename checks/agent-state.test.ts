import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSlotState, parseFields, readSlotState, type SlotState, updateSlotState, writeSlotState } from '../scripts/agents/state.ts';

/**
 * The slot state file (#227, #228): one JSON record per slot, outside the repo. A missing file is
 * no state; a corrupt one is set aside, never silently lost or overwritten unseen.
 */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-state-'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const record: SlotState = { slot: 1, issue: 225, branch: 'fix/225-throttle', assignedAt: '2026-12-06T10:00:00.000Z' };

describe('slot state', () => {
  it('is undefined when there is no file, or no directory', () => {
    expect(readSlotState(dir, 1)).toBeUndefined();
    expect(readSlotState(join(dir, 'missing'), 2)).toBeUndefined();
  });

  it('writes and reads a record, private to the user', () => {
    writeSlotState(dir, record);
    expect(readSlotState(dir, 1)).toEqual(record);
    expect(statSync(join(dir, 'slot-1.json')).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(['slot-1.json']);
  });

  it.each([
    ['not JSON', '{"slot": 1, "issue": '],
    ['the wrong shape', '{"slot": 1, "issue": "225"}'],
    ['another slot’s record', JSON.stringify({ ...record, slot: 2 })],
    ['empty', ''],
  ])('sets a corrupt file aside (%s) and reads as no state', (_, content) => {
    writeFileSync(join(dir, 'slot-1.json'), content);
    expect(readSlotState(dir, 1, () => new Date('2026-12-06T10:30:00.000Z'))).toBeUndefined();
    expect(existsSync(join(dir, 'slot-1.json'))).toBe(false);
    expect(readFileSync(join(dir, 'slot-1.json.corrupt-2026-12-06T10-30-00-000Z'), 'utf8')).toBe(content);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('was unreadable; moved to'));
  });

  it('merges a run’s fields into the record, keeping the slot', () => {
    writeSlotState(dir, record);
    updateSlotState(dir, 1, { worker: 'fl-s1-225', sessionId: 'a1b2c3', log: '/logs/run.log', startedAt: '2026-12-06T10:05:00.000Z', outcome: 'running' });
    const done = updateSlotState(dir, 1, { outcome: 'pr', pr: 240, endedAt: '2026-12-06T11:00:00.000Z' });
    expect(done).toEqual({ ...record, worker: 'fl-s1-225', sessionId: 'a1b2c3', log: '/logs/run.log', startedAt: '2026-12-06T10:05:00.000Z', outcome: 'pr', pr: 240, endedAt: '2026-12-06T11:00:00.000Z' });
    expect(readSlotState(dir, 1)).toEqual(done);
    const cleared = updateSlotState(dir, 1, { pr: undefined, endedAt: undefined, outcome: 'running' });
    expect(cleared).not.toHaveProperty('pr');
    expect(cleared).not.toHaveProperty('endedAt');
    expect(readSlotState(dir, 1)).toEqual(cleared);
  });

  it('refuses to update a slot with no record, and to write an incomplete one', () => {
    expect(() => updateSlotState(dir, 3, { outcome: 'failed' })).toThrow('slot 3 has no record');
    expect(() => writeSlotState(dir, { slot: 1, issue: 1 } as SlotState)).toThrow('needs slot, issue, branch and assignedAt');
  });

  it('refuses a slot that doesn’t exist', () => {
    expect(() => readSlotState(dir, 4)).toThrow('no slot 4');
    expect(() => writeSlotState(dir, { ...record, slot: 0 })).toThrow('no slot 0');
  });

  it('clears a record, and clearing nothing is fine', () => {
    writeSlotState(dir, record);
    clearSlotState(dir, 1);
    clearSlotState(dir, 1);
    expect(readSlotState(dir, 1)).toBeUndefined();
  });

  it('parses key=value fields, keeping digits as numbers', () => {
    expect(parseFields(['pr=240', 'outcome=pr', 'log=/a=b'])).toEqual({ pr: 240, outcome: 'pr', log: '/a=b' });
    expect(() => parseFields(['outcome'])).toThrow("'outcome' is not key=value");
    expect(parseFields(['sessionId=12345678', 'endedAt=', 'pr='])).toEqual({ sessionId: '12345678', endedAt: undefined, pr: undefined });
    expect(() => parseFields(['pr=abc'])).toThrow('pr is a number');
  });
});

describe('the CLI slot.sh and the runner use', () => {
  const cli = fileURLToPath(new URL('../scripts/agents/state.ts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, SHEARPATH_AGENTS_STATE: dir } });

  it('assigns, sets, gets and clears', () => {
    expect(run('get', '2').stdout).toBe('');
    expect(run('assign', '2', '225', 'fix/225-throttle').status).toBe(0);
    expect(JSON.parse(run('set', '2', 'worker=fl-s2-225', 'outcome=running').stdout)).toMatchObject({ slot: 2, issue: 225, branch: 'fix/225-throttle', worker: 'fl-s2-225', outcome: 'running' });
    expect(JSON.parse(run('get', '2').stdout)).toMatchObject({ issue: 225, worker: 'fl-s2-225' });
    expect(run('clear', '2').status).toBe(0);
    expect(run('get', '2').stdout).toBe('');
  });

  it('refuses bad input with exit code 2', () => {
    expect(run('assign', '2', 'x', 'b').status).toBe(2);
    expect(run('get', '9').status).toBe(2);
    expect(run('set', '1', 'outcome=pr').stderr).toContain('slot 1 has no record');
  });
});
