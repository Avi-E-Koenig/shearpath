import { describe, expect, it } from 'vitest';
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
});
