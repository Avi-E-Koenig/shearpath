import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAIN_STACK, SLOTS, slotConfig, slotEnv } from '../scripts/agents/slots.ts';

/**
 * Agent slots (#227): slot N is Compose project shearpath-sN on ports 8420 + 10·N, the one above, and 5420 + 10·N, so no
 * slot shares a container, volume or port with another slot or with the user's demo stack.
 */
const cli = fileURLToPath(new URL('../scripts/agents/slots.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

describe('slotConfig', () => {
  it.each([
    [1, 'shearpath-s1', 8430, 8431, 5430],
    [2, 'shearpath-s2', 8440, 8441, 5440],
    [3, 'shearpath-s3', 8450, 8451, 5450],
  ])('slot %i is %s on %i, %i and %i', (slot, project, proxyPort, nextPort, postgresPort) => {
    expect(slotConfig(slot)).toEqual({ slot, project, proxyPort, nextPort, postgresPort, worktree: project });
    expect(slotConfig(String(slot))).toEqual(slotConfig(slot));
  });

  it.each([0, 4, -1, 1.5, '2a', '', ' 1', 'main', undefined, null])('refuses %j', (slot) => {
    expect(() => slotConfig(slot)).toThrow(/no slot .*: the slots are 1, 2, 3/);
  });

  it('keeps every slot apart from the others and from the demo stack', () => {
    const configs = SLOTS.map(slotConfig);
    const ports = configs.flatMap((c) => [c.proxyPort, c.nextPort, c.postgresPort]);
    expect(new Set(ports).size).toBe(ports.length);
    for (const port of MAIN_STACK.ports) expect(ports).not.toContain(port);
    const projects = configs.map((c) => c.project);
    expect(new Set(projects).size).toBe(projects.length);
    expect(projects).not.toContain(MAIN_STACK.project);
  });
});

describe('slotEnv', () => {
  it('sets the Compose project and the ports smoke and e2e read', () => {
    expect(slotEnv(slotConfig(2))).toEqual({ COMPOSE_PROJECT_NAME: 'shearpath-s2', PROXY_PORT: '8440', PROXY_NEXT_PORT: '8441', POSTGRES_PORT: '5440', SOLVER_WORKER_MEMORY: '1536m' });
  });
});

describe('the CLI slot.sh uses', () => {
  it('prints a slot’s variables as KEY=value lines', () => {
    const result = run('env', '3');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('COMPOSE_PROJECT_NAME=shearpath-s3\nPROXY_PORT=8450\nPROXY_NEXT_PORT=8451\nPOSTGRES_PORT=5450\nSOLVER_WORKER_MEMORY=1536m\n');
  });

  it('lists the slots', () => {
    expect(run('list').stdout).toBe('1\n2\n3\n');
  });

  it('refuses an invalid slot with exit code 2 and nothing on stdout', () => {
    const result = run('env', '4');
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('no slot 4');
  });
});
