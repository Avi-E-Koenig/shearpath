// The slot state file (#227, #228): ~/.local/state/shearpath-agents/slot-N.json, outside the repo,
// one per slot, so the orchestrator can recover who works where after a restart. slot.sh's `assign`
// starts it; the worker runner (#229, `fleet spawn` of a `--bg` session) adds the worker, its
// session, log and outcome. Read and write tolerate a missing file (no state) and a corrupt one
// (set aside as slot-N.json.corrupt-<time>, never silently lost).
//   node scripts/agents/state.ts get <slot>                      → the JSON, or nothing
//   node scripts/agents/state.ts assign <slot> <issue> <branch>  → a new record for the slot
//   node scripts/agents/state.ts set <slot> key=value…           → merge fields; `key=` removes one
//   node scripts/agents/state.ts clear <slot>                    → remove the slot's record
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { slotConfig } from './slots.ts';

/** `stopped`: stopped by hand (agent-run.sh stop) with no open question; the slot is free to reuse. */
export type Outcome = 'running' | 'pr' | 'needs-decision' | 'stopped' | 'failed';

export type SlotState = {
  slot: number;
  issue: number;
  branch: string;
  assignedAt: string;
  /** The fleet worker's name, `fl-sN-<issue>` (#229). */
  worker?: string;
  /** The `claude --bg` session's id, as `claude agents --json` lists it. */
  sessionId?: string;
  /** A process id, where there is one; a --bg session is tracked by its session id instead. */
  pid?: number;
  /** The run's directory (brief, values, spawn output, question), outside the repo. */
  run?: string;
  /** The run's session log, saved there when the worker stops. */
  log?: string;
  startedAt?: string;
  endedAt?: string;
  outcome?: Outcome;
  /** The PR the run opened. */
  pr?: number;
};

export const stateDir = (env: NodeJS.ProcessEnv = process.env) => env.SHEARPATH_AGENTS_STATE ?? join(homedir(), '.local/state/shearpath-agents');
const fileOf = (dir: string, slot: number) => join(dir, `slot-${slotConfig(slot).slot}.json`);

const isState = (value: unknown): value is SlotState => {
  const v = value as SlotState;
  return typeof v === 'object' && v !== null && Number.isInteger(v.slot) && Number.isInteger(v.issue) && typeof v.branch === 'string' && typeof v.assignedAt === 'string';
};

/** The slot's state; undefined when there is none. A corrupt file is moved aside, and reported on stderr. */
export function readSlotState(dir: string, slot: number, now = () => new Date()): SlotState | undefined {
  const file = fileOf(dir, slot);
  if (!existsSync(file)) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (isState(value) && value.slot === slot) return value;
  } catch {
    // Not JSON: set aside below.
  }
  const aside = `${file}.corrupt-${now().toISOString().replace(/[:.]/g, '-')}`;
  renameSync(file, aside);
  console.error(`state: ${file} was unreadable; moved to ${aside}`);
  return undefined;
}

/** Writes the slot's state whole, atomically (a temporary file, then a rename). */
export function writeSlotState(dir: string, state: SlotState): void {
  if (!isState(state)) throw new Error('state: a record needs slot, issue, branch and assignedAt');
  mkdirSync(dir, { recursive: true });
  const file = fileOf(dir, state.slot);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

/** Merges fields into the slot's existing state; there must be one. A field set to undefined is removed. */
export function updateSlotState(dir: string, slot: number, fields: { [K in keyof Omit<SlotState, 'slot'>]?: SlotState[K] | undefined }): SlotState {
  const current = readSlotState(dir, slot);
  if (!current) throw new Error(`state: slot ${slot} has no record to update`);
  const next = { ...current, ...fields, slot: current.slot } as SlotState;
  for (const key of Object.keys(next) as (keyof SlotState)[]) if (next[key] === undefined) delete next[key];
  writeSlotState(dir, next);
  return next;
}

export function clearSlotState(dir: string, slot: number): void {
  rmSync(fileOf(dir, slot), { force: true });
}

/** The fields that hold numbers; every other value stays a string, even all digits (a session id). */
const NUMERIC = new Set(['issue', 'pr', 'pid']);

/** `key=value` arguments as fields: issue, pr and pid become numbers; `key=` (empty) removes the key. */
export function parseFields(pairs: readonly string[]): Record<string, string | number | undefined> {
  return Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf('=');
      if (at < 1) throw new Error(`state: '${pair}' is not key=value`);
      const key = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (value === '') return [key, undefined];
      if (NUMERIC.has(key) && !/^\d+$/.test(value)) throw new Error(`state: ${key} is a number, not '${value}'`);
      return [key, NUMERIC.has(key) ? Number(value) : value];
    }),
  );
}

if (import.meta.main) {
  const [command, slot, ...rest] = process.argv.slice(2);
  const dir = stateDir();
  try {
    const n = slotConfig(slot).slot;
    if (command === 'get') {
      const state = readSlotState(dir, n);
      if (state) console.log(JSON.stringify(state));
    } else if (command === 'assign') {
      const [issue, branch] = rest;
      if (!/^\d+$/.test(issue ?? '') || !branch) throw new Error('usage: state.ts assign <slot> <issue> <branch>');
      writeSlotState(dir, { slot: n, issue: Number(issue), branch, assignedAt: new Date().toISOString() });
    } else if (command === 'set') {
      console.log(JSON.stringify(updateSlotState(dir, n, parseFields(rest))));
    } else if (command === 'clear') {
      clearSlotState(dir, n);
    } else {
      throw new Error('usage: state.ts get|assign|set|clear <slot> …');
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
