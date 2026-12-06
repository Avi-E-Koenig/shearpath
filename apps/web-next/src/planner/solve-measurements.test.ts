import { describe, expect, it } from 'vitest';
import { describeMeasurements } from './solve-measurements';

describe("a solve's measurements (#124)", () => {
  it('shows the run, the first layout, and the peak memory as a floor against the limit', () => {
    expect(describeMeasurements({ runSeconds: 31.254, firstLayoutSeconds: 0.053, memoryLimitMb: 1024, peakMemoryMb: 87 })).toBe(
      'ran 31.3 s · first layout at 0.05 s · peak memory ≥ 87 MB of 1024 MB',
    );
  });

  it('shows the limit alone when the peak was not measured, and nothing for a solve that never ran', () => {
    expect(describeMeasurements({ runSeconds: 120.004, memoryLimitMb: 2048 })).toBe('ran 120.0 s · memory limit 2048 MB');
    expect(describeMeasurements({})).toBeUndefined();
  });
});
