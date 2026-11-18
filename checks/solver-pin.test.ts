import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * PackingSolver is pinned to one commit (vault: Solver Version Pin). The solver image, the worker
 * image that copies it, the public benchmark data and the demo's precomputed layout each name it, and they must name the same one:
 * a layout is only reproducible by the solver that made it.
 */

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const pinned = (path: string, pattern: RegExp) => {
  const found = pattern.exec(read(path))?.[1];
  if (!found) throw new Error(`${path} names no PackingSolver commit`);
  return found;
};

describe('the PackingSolver pin', () => {
  it('is the same commit in the solver image, the worker image, the benchmark data and the demo layout', () => {
    const image = pinned('solver/Dockerfile', /^ARG PACKINGSOLVER_COMMIT=([0-9a-f]{40})$/m);
    expect(pinned('benchmarks/public/fetch.sh', /^COMMIT=([0-9a-f]{40})$/m)).toBe(image);
    expect(pinned('packages/solver-adapter/src/domain/precomputed.ts', /solverCommit: '([0-9a-f]{40})'/)).toBe(image);
    expect(pinned('apps/solver-worker/Dockerfile', /^ARG SOLVER_COMMIT=([0-9a-f]{40})$/m)).toBe(image);
  });
});
