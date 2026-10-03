// Spike (issue #26, step 4): summarise E1 and replay its improvement timelines to tune the quiet-period stop.
import { readFile } from "node:fs/promises";
const load = async (f: string) => (await readFile(`results/${f}.jsonl`, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const q = (xs: number[], p: number) => xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

for (const run of ["e1-3nhr-120", "e1-vsbpp-300"]) {
  const rs = (await load(run)).filter((r) => r.outcome === "solved");
  const gaps = rs.map((r) => r.gap), last = rs.map((r) => r.improvements.at(-1)?.[0] ?? 0);
  const early = rs.filter((r) => r.ms < (r.limitS - 1) * 1000).length;
  console.log(`\n## ${run}: ${rs.length} solved`);
  console.log(`gap: =0 ${gaps.filter((g) => g === 0).length}, <0 ${gaps.filter((g) => g < 0).length}, >0 ${gaps.filter((g) => g > 0).length}; mean ${(gaps.reduce((a, b) => a + b, 0) / gaps.length * 100).toFixed(3)}%, max ${(Math.max(...gaps) * 100).toFixed(2)}%`);
  console.log(`finished before the limit (optimal or proven): ${early}, ran to the limit: ${rs.length - early}`);
  console.log(`last improvement s: median ${q(last, 0.5)}, p90 ${q(last, 0.9)}, max ${Math.max(...last)}`);

  // Replay: stop at the first quiet period longer than max(W, k × t_last); a run that ended on its own keeps its end time.
  const fullTime = rs.reduce((n, r) => n + r.ms / 1000, 0);
  const finalOf = (r: any) => r.improvements.at(-1)[1];
  console.log("W   k   runs that lose  value lost (sum of relative)  time used");
  for (const W of [5, 10, 20, 30, 45, 60]) for (const k of [0, 1, 2, 4]) {
    let lost = 0, losers = 0, time = 0;
    for (const r of rs) {
      const imp = r.improvements; let i = 1, best = imp[0][1], tl = imp[0][0];
      const end = r.ms / 1000;
      let stopAt = end;
      for (;;) {
        const s = tl + Math.max(W, k * tl);
        if (i < imp.length && imp[i][0] <= s) { best = imp[i][1]; tl = imp[i][0]; i++; continue; }
        stopAt = Math.min(s, end); break;
      }
      const loss = (best - finalOf(r)) / finalOf(r);
      if (loss > 1e-9) { losers++; lost += loss; }
      time += stopAt;
    }
    console.log(`${String(W).padEnd(3)} ${String(k).padEnd(3)} ${String(losers).padStart(14)}  ${(lost * 100).toFixed(3).padStart(26)}%  ${(time / fullTime * 100).toFixed(0).padStart(8)}%`);
  }
}
