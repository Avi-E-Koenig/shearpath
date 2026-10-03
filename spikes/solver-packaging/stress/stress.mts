// Spike (issue #26, step 4): stress-test PackingSolver's guillotine solver on public benchmarks.
// node stress.mts --set 3nhr|vsbpp|real --run NAME [--sample N | --ids a,b] [--limit S]
//                 [--early W,k] [--concurrency 5] [--memory 512m] [--hard-timeout S] [--mem-sample] [--image TAG]
// Results append to results/NAME.jsonl (resumable). Run benchmarks/public/fetch.sh first.
import { spawn } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const HERE = dirname(new URL(import.meta.url).pathname);
// Benchmark data lives outside the throwaway spike, in benchmarks/ at the repo root.
const BENCHMARKS = resolve(HERE, "../../../benchmarks");
const BENCH = join(BENCHMARKS, "public/.data/packingsolver/data/rectangle");

// The two public benchmark sets closest to Shearpath's problem, run the way upstream's run_benchmarks.py
// runs them, plus the anonymized real-case sample compared with the plans its original optimizer made.
const SETS = {
  // One sheet size, three-stage non-exact cuts, rotation allowed. Value: number of sheets.
  "3nhr": { dir: BENCH, csv: "data_bin_packing_3nhr.csv", objective: "bin-packing", settings: ["--predefined", "3NHR"] },
  // Several sheet sizes with costs, two-stage, rotation allowed. Value: total sheet cost.
  "vsbpp": { dir: BENCH, csv: "data_variable_sized_bin_packing_2nhr_cintra2008.csv", objective: "variable-sized-bin-packing", settings: ["--predefined", "2NHR"] },
  // Real cases (benchmarks/real-cases/sample): three stages, either first-cut direction, rotation allowed, cost = area.
  // Value: sheet area in mm²; the reference is the area the original plans used.
  "real": { dir: join(BENCHMARKS, "real-cases/sample"), csv: "index.csv", objective: "variable-sized-bin-packing",
    settings: ["--number-of-stages", "3", "--first-stage-orientation", "any"] },
} as const;

const { values: opt } = parseArgs({ options: {
  set: { type: "string" }, run: { type: "string" }, sample: { type: "string" }, ids: { type: "string" },
  limit: { type: "string", default: "60" }, early: { type: "string" },
  concurrency: { type: "string", default: "5" }, memory: { type: "string", default: "512m" },
  // Seconds before the safety net kills the process; defaults to 30 s past the solver limit. Lower it to test the kill path.
  "hard-timeout": { type: "string" },
  // Poll docker stats once a second and record each run's peak memory (adds a little overhead).
  "mem-sample": { type: "boolean", default: false },
  // Solver image to run; build another PackingSolver commit under its own tag to compare (see the Dockerfile).
  image: { type: "string", default: "shearpath-solver-spike" },
} });
const set = SETS[opt.set as keyof typeof SETS];
if (!set || !opt.run) throw new Error("--set 3nhr|vsbpp|real and --run NAME are required");
const DATA = set.dir;
const LIMIT_S = Number(opt.limit);
const [W, K] = opt.early ? opt.early.split(",").map(Number) : [null, null];
const RESULTS = join(HERE, "results", `${opt.run}.jsonl`);

type Rect = { w: number; h: number; copies: number; cost: number };
const readRects = async (path: string): Promise<Rect[]> => {
  const [header, ...rows] = (await readFile(path, "utf8")).trim().split("\n");
  const col = (name: string) => header.split(",").indexOf(name);
  const [w, h, c, k] = [col("WIDTH"), col("HEIGHT"), col("COPIES"), col("COST")];
  return rows.map((r) => r.split(",").map(Number)).map((v) =>
    ({ w: v[w], h: v[h], copies: c >= 0 ? v[c] : 1, cost: k >= 0 ? v[k] : v[w] * v[h] }));
};

// A solver log row: time in seconds, then the objective value of a new best solution.
const IMPROVEMENT = /^\s*(\d+\.\d+)\s+(\d[\d.e+]*)\s/;

// Run the container, streaming its log. With --early, stop once nothing better has appeared
// for max(W, k × time of the last improvement); the certificate on disk is always the best so far.
function solve(container: string, work: string, args: string[]) {
  return new Promise<{ log: string; stop: string; exit: number | null; peakMiB: number | null }>((done) => {
    const child = spawn("docker", ["run", "--rm", "--name", container, `--memory=${opt.memory}`,
      `--memory-swap=${opt.memory}`, "--cpus=1", "-v", `${resolve(work)}:/work`, opt.image!, ...args]);
    let log = "", pending = "", stop = "solver-finished", lastWall: number | null = null, lastT = 0;
    const kill = (why: string) => { if (stop === "solver-finished") { stop = why; spawn("docker", ["kill", container]); } };
    const onData = (chunk: Buffer) => {
      log += chunk; pending += chunk;
      const lines = pending.split("\n"); pending = lines.pop()!;
      for (const m of lines.map((l) => l.match(IMPROVEMENT)).filter(Boolean)) { lastWall = performance.now(); lastT = +m![1]; }
    };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    let peakMiB: number | null = null;
    const toMiB = (v: string) => { const m = v.match(/([\d.]+)\s*([KMG]i?B|B)/); if (!m) return 0;
      return +m[1] * ({ B: 1 / 1048576, KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 } as Record<string, number>)[m[2]]; };
    const sampler = opt["mem-sample"] ? setInterval(() => {
      const st = spawn("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", container]);
      let out = ""; st.stdout.on("data", (c: Buffer) => { out += c; });
      st.on("close", () => { const v = toMiB(out.split("/")[0]); if (v > 0) peakMiB = Math.max(peakMiB ?? 0, v); });
    }, 1000) : null;
    const watch = setInterval(() => {
      if (W !== null && lastWall !== null && (performance.now() - lastWall) / 1000 > Math.max(W, K! * lastT)) kill("quiet-period");
    }, 250);
    // Safety net above the solver's own limit: a hung process is killed, container included.
    const hard = setTimeout(() => kill("process-timeout"), Number(opt["hard-timeout"] ?? LIMIT_S + 30) * 1000);
    child.on("close", (exit) => { clearInterval(watch); clearTimeout(hard); if (sampler) clearInterval(sampler);
      done({ log, stop, exit, peakMiB: peakMiB === null ? null : +(peakMiB as number).toFixed(1) }); });
  });
}

// Independent check of the certificate: every piece is an ordered item at its size (either way
// round), inside its sheet, overlapping nothing, and every item is placed exactly as often as ordered.
function check(cert: string, items: Rect[], bins: Rect[]) {
  const rows = cert.trim().split("\n").slice(1).map((r) => r.split(",").map(Number));
  // PLATE_ID,COPIES,NODE_ID,X,Y,WIDTH,HEIGHT,TYPE,CUT,PARENT; depth 0 is the sheet, its TYPE the sheet type.
  const sheets = rows.filter((c) => c[8] === 0).map((c) => ({ plate: c[0], copies: c[1], type: c[7], w: c[5], h: c[6] }));
  const pieces = rows.filter((c) => c[8] > 0 && c[7] >= 0).map((c) => ({ plate: c[0], copies: c[1], type: c[7], x: c[3], y: c[4], w: c[5], h: c[6] }));
  const problems = new Set<string>();
  const byPlate = new Map(sheets.map((s) => [s.plate, s]));
  const placed = items.map(() => 0);
  for (const p of pieces) {
    const it = items[p.type], s = byPlate.get(p.plate);
    if (!it) { problems.add("unknown item type"); continue; }
    if (!((p.w === it.w && p.h === it.h) || (p.w === it.h && p.h === it.w))) problems.add("piece at wrong size");
    if (!s || p.x < 0 || p.y < 0 || p.x + p.w > s.w || p.y + p.h > s.h) problems.add("piece outside its sheet");
    placed[p.type] += p.copies;
  }
  for (const ps of Map.groupBy(pieces, (p) => p.plate).values()) {
    const xs = ps.toSorted((a, b) => a.x - b.x);
    for (let i = 0; i < xs.length; i++)
      for (let j = i + 1; j < xs.length && xs[j].x < xs[i].x + xs[i].w; j++)
        if (xs[i].y < xs[j].y + xs[j].h && xs[j].y < xs[i].y + xs[i].h) problems.add("overlap");
  }
  items.forEach((it, k) => { if (placed[k] !== it.copies) problems.add("item count mismatch"); });
  const sheetCount = sheets.reduce((n, s) => n + s.copies, 0);
  const cost = sheets.reduce((n, s) => n + s.copies * (bins[s.type]?.cost ?? NaN), 0);
  return { problems: [...problems], sheetCount, cost };
}

async function runOne(path: string, bks: number) {
  const base0 = { id: path, set: opt.set, limitS: LIMIT_S, early: opt.early ?? null, concurrency: Number(opt.concurrency), bks };
  const work = await mkdtemp(join(tmpdir(), "stress-"));
  await copyFile(join(DATA, `${path}_items.csv`), join(work, "items.csv"));
  await copyFile(join(DATA, `${path}_bins.csv`), join(work, "bins.csv"));
  const items = await readRects(join(work, "items.csv")), bins = await readRects(join(work, "bins.csv"));
  const args = ["--items", "/work/items.csv", "--bins", "/work/bins.csv", "--bin-infinite-copies",
    "--objective", set.objective, ...set.settings, "--time-limit", String(LIMIT_S),
    "--certificate", "/work/solution.csv", "--verbosity-level", "1", "--linear-programming-solver", "highs"];
  const started = performance.now();
  const { log, stop, exit, peakMiB } = await solve(`stress-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, work, args);
  const ms = Math.round(performance.now() - started);
  const base = { ...base0, peakMiB };
  const improvements = [...log.matchAll(new RegExp(IMPROVEMENT, "gm"))].map((m) => [+m[1], +m[2]]);
  const cert = await readFile(join(work, "solution.csv"), "utf8").catch(() => "");
  await rm(work, { recursive: true, force: true });
  // A killed or crashed run may still have left its best layout on disk. Keep it if it passes the
  // check, and record why the run ended; without a valid layout, the reason is the outcome.
  const interrupted = stop === "process-timeout" ? "timeout" : stop === "solver-finished" && exit === 137 ? "oom"
    : stop === "solver-finished" && exit !== 0 ? "error" : null;
  const checked = cert ? check(cert, items, bins) : null;
  if (!checked || checked.problems.length) {
    return { ...base, outcome: interrupted ?? (checked ? "check-failed" : "no-certificate"), interrupted, ms, stop,
      problems: checked?.problems ?? [], improvements, items: items.length };
  }
  const { sheetCount, cost } = checked;
  const value = set.objective === "bin-packing" ? sheetCount : cost;
  return { ...base, outcome: "solved", interrupted, ms, stop, value, sheetCount,
    gap: +((value - bks) / bks).toFixed(6), problems: [], improvements, items: items.reduce((n, i) => n + i.copies, 0) };
}

const rows = (await readFile(join(DATA, set.csv), "utf8")).trim().split("\n").slice(1).map((r) => r.split(","));
let pool = rows.map((r) => ({ path: r[0], bks: Number(r[1]) }));
if (opt.ids) pool = pool.filter((p) => opt.ids!.split(",").includes(p.path));
else if (opt.sample) { const n = Number(opt.sample); pool = pool.filter((_, i) => i % Math.ceil(pool.length / n) === 0).slice(0, n); }
await mkdir(dirname(RESULTS), { recursive: true });
const done = new Set((await readFile(RESULTS, "utf8").catch(() => "")).split("\n").flatMap((l) => { try { return [JSON.parse(l).id]; } catch { return []; } }));
const queue = pool.filter((p) => !done.has(p.path));
console.log(`${opt.run}: ${queue.length} to run (${done.size} done), set=${opt.set}, limit=${LIMIT_S}s, early=${opt.early ?? "off"}, concurrency=${opt.concurrency}`);
let n = 0;
await Promise.all(Array.from({ length: Number(opt.concurrency) }, async () => {
  for (let p = queue.shift(); p; p = queue.shift()) {
    const r = await runOne(p.path, p.bks);
    await appendFile(RESULTS, JSON.stringify(r) + "\n");
    console.log(`[${++n}] ${r.id} ${r.outcome} ${r.stop} ${r.ms}ms value=${"value" in r ? r.value : "-"} bks=${r.bks}${"gap" in r ? ` gap=${(r.gap * 100).toFixed(2)}%` : ""}`);
  }
}));
