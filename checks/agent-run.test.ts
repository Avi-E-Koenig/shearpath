import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSlotState, writeSlotState } from '../scripts/agents/state.ts';

/**
 * The worker runner (#229) against stand-ins for fleet, gh and slot.sh: what start, stop and finish
 * leave behind in the state, the labels and the migration lock, above all when they fail.
 */
const runner = new URL('../scripts/agents/agent-run.sh', import.meta.url).pathname;
const stateTs = new URL('../scripts/agents/state.ts', import.meta.url).pathname;
const migration = new URL('../scripts/agents/migration.sh', import.meta.url).pathname;

let dir: string;
let fake: string;
let state: string;

const write = (name: string, body: string) => {
  writeFileSync(join(fake, name), body);
  chmodSync(join(fake, name), 0o755);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
  fake = join(dir, 'bin');
  state = join(dir, 'state');
  spawnSync('mkdir', ['-p', fake, state]);
  // fleet: bare prints its usage and exits 1, like the real one.
  write(
    'fleet',
    `#!/usr/bin/env bash
echo "fleet $*" >> "${dir}/calls"
case "\${1:-}" in
  '') echo "\${FAKE_FLEET_USAGE:-usage: fleet spawn <name> <dir> [--mcp-config <file|json>]}"; exit 1 ;;
  ls) cat "${dir}/ls" 2>/dev/null; exit 0 ;;
  spawn) [[ -z \${FAKE_SPAWN_FAIL:-} ]] || { echo "spawn failed"; exit 1; }; echo "\${FAKE_SPAWN_OUT:-spawned $2 id=8d274fc0 dir=$3}" ;;
  *) exit 0 ;;
esac
`,
  );
  write(
    'gh',
    `#!/usr/bin/env bash
echo "gh $*" >> "${dir}/calls"
case "$1 $2" in
  'issue view') cat "${dir}/issue.json" ;;
  'pr list') echo "\${FAKE_PR:-}" ;;
  api*) echo "" ;;
esac
`,
  );
  write(
    'slot.sh',
    `#!/usr/bin/env bash
echo "slot.sh $*" >> "${dir}/calls"
[[ $1 != assign || -z \${FAKE_ASSIGN_FAIL:-} ]] || exit 1
[[ $1 != assign ]] || node "${stateTs}" assign "$2" "$3" "$4"
`,
  );
  issue({ labels: ['ready-for-agent'] });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function issue({ labels }: { labels: string[] }) {
  writeFileSync(join(dir, 'issue.json'), JSON.stringify({ state: 'OPEN', title: 'test: a small thing', labels: labels.map((name) => ({ name })) }));
}

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('bash', [runner, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fake}:${process.env.PATH}`, FLEET: join(fake, 'fleet'), SHEARPATH_AGENTS_SLOT_SH: join(fake, 'slot.sh'), SHEARPATH_AGENTS_STATE: state, ...env },
  });
  return { status: result.status, out: result.stdout + result.stderr };
}

const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '');
const holder = () => spawnSync('bash', [migration, 'holder'], { encoding: 'utf8', env: { ...process.env, SHEARPATH_AGENTS_STATE: state } }).stdout.trim();
const record = (fields: object) => writeSlotState(state, { slot: 1, issue: 154, branch: 'test/154-x', assignedAt: '2026-12-06T03:00:00.000Z', worker: 'fl-s1-154', ...fields });

describe('agent-run.sh start', () => {
  it('spawns with the Playwright-only MCP config and records the worker, though bare fleet exits 1', () => {
    const { status, out } = run(['start', '154', '1']);
    expect(status, out).toBe(0);
    expect(calls()).toMatch(/fleet spawn fl-s1-154 \S+shearpath-s1 --rc --report-to orchestrator-shearpath --board shearpath-agents --model opus --mcp-config \S+\/mcp\.json -f /);
    expect(calls()).toContain('gh issue edit 154 --repo Avi-E-Koenig/shearpath --add-label agent:running');
    expect(readSlotState(state, 1)).toMatchObject({ issue: 154, worker: 'fl-s1-154', sessionId: '8d274fc0', outcome: 'running' });
  });

  it('refuses a fleet without --mcp-config before it changes anything', () => {
    const { status, out } = run(['start', '154', '1'], { FAKE_FLEET_USAGE: 'usage: fleet spawn <name> <dir>' });
    expect(status).toBe(1);
    expect(out).toContain('this fleet has no --mcp-config');
    expect(calls()).not.toMatch(/issue edit|slot\.sh|fleet spawn/);
  });

  it('refuses an unreadable --extra-file before it changes anything', () => {
    issue({ labels: ['ready-for-agent', 'migration'] });
    const { status, out } = run(['start', '154', '1', '--extra-file', join(dir, 'missing.md')]);
    expect(status).toBe(2);
    expect(out).toContain("can't read");
    expect(calls()).not.toMatch(/issue edit|slot\.sh/);
    expect(holder()).toBe('');
  });

  it('undoes the lock, the label and the state when the spawn fails', () => {
    issue({ labels: ['ready-for-agent', 'migration'] });
    const { status, out } = run(['start', '154', '1'], { FAKE_SPAWN_FAIL: '1' });
    expect(status).toBe(1);
    expect(out).toContain('undoing');
    expect(calls()).toContain('--remove-label agent:running');
    expect(holder()).toBe('');
    expect(readSlotState(state, 1)).toMatchObject({ outcome: 'failed' });
  });

  it('leaves a lock the slot already held when it fails', () => {
    issue({ labels: ['ready-for-agent', 'migration'] });
    spawnSync('bash', [migration, 'claim', '1', '154'], { env: { ...process.env, SHEARPATH_AGENTS_STATE: state } });
    expect(run(['start', '154', '1'], { FAKE_ASSIGN_FAIL: '1' }).status).toBe(1);
    expect(holder()).toMatch(/^slot=1 issue=154/);
  });

  it('keeps a migration ticket queued while another slot holds the lock', () => {
    issue({ labels: ['ready-for-agent', 'migration'] });
    spawnSync('bash', [migration, 'claim', '2', '300'], { env: { ...process.env, SHEARPATH_AGENTS_STATE: state } });
    const { status, out } = run(['start', '154', '1']);
    expect(status).toBe(3);
    expect(out).toContain('stays queued');
    expect(calls()).not.toMatch(/issue edit|slot\.sh|fleet spawn/);
  });

  it('keeps a missing or all-digit session id from breaking the record', () => {
    expect(run(['start', '154', '1'], { FAKE_SPAWN_OUT: 'spawned fl-s1-154 id=12345678 dir=x' }).status).toBe(0);
    expect(readSlotState(state, 1)?.sessionId).toBe('12345678');
    record({ outcome: 'stopped', sessionId: 'old' });
    const { status, out } = run(['start', '154', '1'], { FAKE_SPAWN_OUT: 'spawned, but no id here' });
    expect(status, out).toBe(0);
    expect(out).toContain('no session id');
    expect(readSlotState(state, 1)).toMatchObject({ outcome: 'running' });
    expect(readSlotState(state, 1)).not.toHaveProperty('sessionId');
  });

  it('refuses a slot waiting on a decision unless --force', () => {
    record({ outcome: 'needs-decision' });
    const refused = run(['start', '200', '1']);
    expect(refused.status).toBe(1);
    expect(refused.out).toContain('waiting on a decision');
    expect(run(['start', '200', '1', '--force']).status).toBe(0);
  });
});

describe('agent-run.sh stop and finish', () => {
  it('stop frees the slot (outcome stopped), so the next start goes ahead', () => {
    record({ outcome: 'running', run: dir });
    expect(run(['stop', '1']).status).toBe(0);
    expect(readSlotState(state, 1)).toMatchObject({ outcome: 'stopped' });
    expect(run(['start', '154', '1']).status).toBe(0);
  });

  it('stop keeps an open question open', () => {
    record({ outcome: 'needs-decision', run: dir });
    expect(run(['stop', '1']).status).toBe(0);
    expect(readSlotState(state, 1)).toMatchObject({ outcome: 'needs-decision' });
  });

  it('finish without a PR, or --give-up, releases the migration lock', () => {
    record({ outcome: 'running', run: dir });
    spawnSync('bash', [migration, 'claim', '1', '154'], { env: { ...process.env, SHEARPATH_AGENTS_STATE: state } });
    const { status, out } = run(['finish', '1', '--give-up']);
    expect(status, out).toBe(0);
    expect(calls()).toContain('--add-label agent:failed');
    expect(readSlotState(state, 1)).toMatchObject({ outcome: 'failed' });
    expect(holder()).toBe('');
  });
});
