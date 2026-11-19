import { describe, expect, it } from 'vitest';
import { liveTopics } from '../src/index.ts';

describe('live topics (ADR 0013)', () => {
  const cuttingJobId = '6f1c1b1e-0000-4000-8000-000000000001';

  it('sends stock changes to stock, and a reservation to its cutting job as well', () => {
    expect(liveTopics('IntakeRecorded', { lotId: 'x' })).toEqual(['stock']);
    expect(liveTopics('StockReserved', { cuttingJobId })).toEqual(['stock', `job:${cuttingJobId}`]);
    expect(liveTopics('TransferReceived', {})).toEqual(['stock']);
    // A cut or fold consumes and makes stock, so its report reaches both.
    expect(liveTopics('ProductionReported', { cuttingJobId })).toEqual(['stock', `job:${cuttingJobId}`]);
  });

  it('sends orders to orders, and a job’s solves, candidates and release to the job', () => {
    expect(liveTopics('OrderApproved', { orderId: 'x' })).toEqual(['orders']);
    for (const type of ['CuttingJobCreated', 'SolveRequested', 'SolveFailed', 'LayoutCandidateReady', 'LayoutReleased']) {
      expect(liveTopics(type, { cuttingJobId })).toEqual([`job:${cuttingJobId}`]);
    }
  });

  it('sends an event type it doesn’t know nowhere', () => {
    expect(liveTopics('SomethingNew', { cuttingJobId })).toEqual([]);
  });
});
