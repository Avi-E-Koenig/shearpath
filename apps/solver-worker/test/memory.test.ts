import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { solveMemory } from '../src/solver/memory.ts';

const worker = { SOLVER_MEMORY_MB: 1024, SOLVER_WORKER_MEMORY: '1536m', SOLVER_CONCURRENCY: 1 };
const auto = { mode: 'interactive', stopMethod: 'auto' } as const;

describe("a solve's memory limit (#125)", () => {
  it("is the request's memoryMb, or the worker's default", () => {
    expect(solveMemory(auto, worker)).toEqual({ kind: 'ok', mb: 1024 });
    expect(solveMemory({ ...auto, memoryMb: 512 }, worker)).toEqual({ kind: 'ok', mb: 512 });
    expect(solveMemory({ ...auto, memoryMb: 2048 }, { ...worker, SOLVER_WORKER_MEMORY: '2560m' })).toEqual({ kind: 'ok', mb: 2048 });
  });

  it('refuses more than the container leaves one solve, rather than risk an OOM kill', () => {
    expect(solveMemory({ ...auto, memoryMb: 1025 }, worker)).toEqual({ kind: 'too-large', reason: expect.stringMatching(/1025 MB.*at most 1024 MB/) });
    expect(solveMemory({ ...auto, memoryMb: 1024 }, { ...worker, SOLVER_WORKER_MEMORY: '2560m', SOLVER_CONCURRENCY: 2 })).toEqual({ kind: 'ok', mb: 1024 });
    expect(solveMemory({ ...auto, memoryMb: 1025 }, { ...worker, SOLVER_WORKER_MEMORY: '2560m', SOLVER_CONCURRENCY: 2 }).kind).toBe('too-large');
  });

  it("refuses the worker's default too, when it is more than the container leaves one solve", () => {
    // Two default 1024 MB solves in a 1536m container would OOM-kill it.
    expect(solveMemory(auto, { ...worker, SOLVER_CONCURRENCY: 2 })).toEqual({ kind: 'too-large', reason: expect.stringMatching(/1024 MB.*at most 512 MB/) });
  });
});

describe("the worker's memory settings (#125)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const set = (env: Record<string, string>) => Object.entries(env).forEach(([name, value]) => vi.stubEnv(name, value));

  it('takes any size Compose reads, two-letter units too', () => {
    set({ SOLVER_WORKER_MEMORY: '2gb', SOLVER_MEMORY_MB: '1024', SOLVER_CONCURRENCY: '1' });
    expect(loadConfig().SOLVER_WORKER_MEMORY).toBe('2gb');
  });

  it("refuses to start with a size Compose wouldn't read, or a default solve the container can't hold", () => {
    set({ SOLVER_WORKER_MEMORY: 'lots', SOLVER_MEMORY_MB: '1024', SOLVER_CONCURRENCY: '1' });
    expect(() => loadConfig()).toThrow(/SOLVER_WORKER_MEMORY/);
    set({ SOLVER_WORKER_MEMORY: '1536m', SOLVER_MEMORY_MB: '1024', SOLVER_CONCURRENCY: '2' });
    expect(() => loadConfig()).toThrow(/SOLVER_MEMORY_MB/);
    set({ SOLVER_WORKER_MEMORY: '2560m', SOLVER_MEMORY_MB: '1024', SOLVER_CONCURRENCY: '2' });
    expect(loadConfig().SOLVER_CONCURRENCY).toBe(2);
  });
});
