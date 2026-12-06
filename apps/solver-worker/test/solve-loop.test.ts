import { fileURLToPath } from 'node:url';
import { Logger } from '@nestjs/common';
import type { ClaimedSolve, SolveInstance } from '@shearpath/planning';
import * as planning from '@shearpath/planning';
import type { Database, WorkspaceId } from '@shearpath/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SolveLoop, type SolverSetup } from '../src/solve-loop.ts';

// The loop without a database: the planning calls it makes are stubbed, the solver is the fake.
vi.mock('@shearpath/planning', async (original) => ({
  ...(await original<typeof import('@shearpath/planning')>()),
  claimSolveJob: vi.fn(),
  completeSolveJob: vi.fn(),
  abandonSolveAttempt: vi.fn(),
  renewSolveLease: vi.fn(async () => true),
  releaseSolveAttempt: vi.fn(async () => 'requeued'),
}));

const instance: SolveInstance = {
  sheet: { widthMm: 1000, lengthMm: 1500, count: 10 },
  items: [
    { id: 'panels', widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
    { id: 'blanks', widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: true },
  ],
  stages: 3,
  kerfMm: 0,
  edgeTrimMm: 0,
  firstCut: 'any',
};
const claimed: ClaimedSolve = {
  workspaceId: '00000000-0000-0000-0000-000000000001' as WorkspaceId,
  solveJobId: 'solve-1',
  cuttingJobId: 'job-1',
  attemptToken: 'token-1',
  attempt: 1,
  instance,
  settings: { mode: 'interactive', stopMethod: 'auto' },
};
const solver: SolverSetup = {
  command: (args) => ({ file: 'env', args: ['FAKE_SOLVER=finish', process.execPath, fileURLToPath(new URL('./fake-solver.ts', import.meta.url)), ...args] }),
  commit: '0'.repeat(40),
};

describe('the solve loop (#124)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('keeps and logs what the solver measured when saving its result throws', async () => {
    vi.stubEnv('SOLVER_POLL_MS', '20');
    vi.mocked(planning.claimSolveJob).mockResolvedValueOnce(claimed).mockResolvedValue(undefined);
    vi.mocked(planning.completeSolveJob).mockRejectedValue(new Error('connection reset'));
    vi.mocked(planning.abandonSolveAttempt).mockResolvedValue('requeued');
    const logged = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const loop = new SolveLoop({} as Database, solver);
    loop.onApplicationBootstrap();
    try {
      await vi.waitFor(() => expect(planning.abandonSolveAttempt).toHaveBeenCalled(), { timeout: 10_000 });
    } finally {
      await loop.onApplicationShutdown();
    }

    const metrics = expect.objectContaining({ runSeconds: expect.any(Number), memoryLimitMb: 1024 });
    expect(planning.abandonSolveAttempt).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reason: 'an error in the worker', metrics }));
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'solve-attempt', solveJobId: 'solve-1', attempt: 1, outcome: 'requeued', runSeconds: expect.any(Number) }),
    );
  });
});
