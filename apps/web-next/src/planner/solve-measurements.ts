// What a solve's ending attempt measured (#124), as the job's solves list shows it. The peak memory
// is sampled from the solver's high-water mark while it ran, so it is a floor: "≥ N MB".

export interface SolveMeasurements {
  readonly runSeconds?: number;
  readonly firstLayoutSeconds?: number;
  readonly memoryLimitMb?: number;
  readonly peakMemoryMb?: number;
}

const seconds = (value: number) => `${value < 10 ? value.toFixed(2) : value.toFixed(1)} s`;

/** The measurements as one line, or undefined for a solve that has none (queued, running, or never run). */
export function describeMeasurements(run: SolveMeasurements): string | undefined {
  const parts: string[] = [];
  if (run.runSeconds !== undefined) parts.push(`ran ${seconds(run.runSeconds)}`);
  if (run.firstLayoutSeconds !== undefined) parts.push(`first layout at ${seconds(run.firstLayoutSeconds)}`);
  const limit = run.memoryLimitMb === undefined ? undefined : `${run.memoryLimitMb} MB`;
  if (run.peakMemoryMb !== undefined) parts.push(`peak memory ≥ ${run.peakMemoryMb} MB${limit ? ` of ${limit}` : ''}`);
  else if (limit) parts.push(`memory limit ${limit}`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}
