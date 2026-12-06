import { readFileSync } from 'node:fs';

/**
 * Tracks a solver process's peak resident memory (#124) from the kernel's own high-water mark,
 * VmHWM in /proc/<pid>/status. Each sample reads the peak so far, so samples taken while the
 * process lives (at start, on every line it prints, on a timer, and just before the worker kills
 * it) give its peak up to then. Growth after
 * the last sample, before a process exits by itself, goes unseen: the figure is a floor. It is
 * per process, unlike the container's cgroup counters, which hold Node and every other solve.
 * Outside Linux, or once the process is gone, a sample reads nothing and the peak stays unknown.
 */
export function peakMemorySampler(pid: number | undefined, read: (path: string) => string = (path) => readFileSync(path, 'utf8')) {
  let peakKb: number | undefined;
  return {
    sample() {
      if (pid === undefined) return;
      let status: string;
      try {
        status = read(`/proc/${pid}/status`);
      } catch {
        return;
      }
      const kb = vmHwmKb(status);
      if (kb !== undefined && (peakKb === undefined || kb > peakKb)) peakKb = kb;
    },
    /** The peak seen, in whole MB rounded down, so it stays a floor; undefined before any sample. */
    get mb(): number | undefined {
      return peakKb === undefined ? undefined : Math.floor(peakKb / 1024);
    },
  };
}

export function vmHwmKb(status: string): number | undefined {
  const match = /^VmHWM:\s+(\d+)\s+kB$/m.exec(status);
  return match ? Number(match[1]) : undefined;
}
