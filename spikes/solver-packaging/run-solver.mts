// Spike (issue #26): call PackingSolver as a separate process with a time limit,
// parse its certificate, and check the layout independently (ADR 0005).
// Run with: node spikes/solver-packaging/run-solver.mts [--direct]
//   default:  docker run shearpath-solver-spike
//   --direct: packingsolver_rectangleguillotine on PATH (inside the container on a host)
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

type Sheet = { width: number; height: number; copies: number };
type OrderItem = { id: string; width: number; height: number; copies: number };
// item is undefined when the solver reports an item type we never sent.
type Placement = { sheet: number; copies: number; item: OrderItem | undefined; x: number; y: number; width: number; height: number };
type Layout = { sheets: { sheet: number; copies: number }[]; placements: Placement[] };

// The demo instance: two 1000 × 1500 sheets, O-101 (8 panels) and O-102 (6 blanks).
const sheet: Sheet = { width: 1000, height: 1500, copies: 2 };
const items: OrderItem[] = [
  { id: "O-101 panel", width: 500, height: 500, copies: 8 },
  { id: "O-102 blank", width: 300, height: 500, copies: 6 },
];

const SOLVER_TIME_LIMIT_S = 5;
const PROCESS_TIMEOUT_MS = (SOLVER_TIME_LIMIT_S + 10) * 1000;
// Container memory cap; the demo instance was also run at 16m.
const SOLVER_MEMORY = process.env.SOLVER_MEMORY ?? "64m";
// Solver image; set it to compare another PackingSolver commit (see the Dockerfile).
const SOLVER_IMAGE = process.env.SOLVER_IMAGE ?? "shearpath-solver-spike";

async function solve(direct: boolean): Promise<{ layout: Layout; ms: number }> {
  const dir = await mkdtemp(join(tmpdir(), "solver-"));
  await writeFile(join(dir, "items.csv"),
    "ID,WIDTH,HEIGHT,COPIES\n" + items.map((p, i) => `${i},${p.width},${p.height},${p.copies}`).join("\n") + "\n");
  await writeFile(join(dir, "bins.csv"), `ID,WIDTH,HEIGHT,COPIES\n0,${sheet.width},${sheet.height},${sheet.copies}\n`);

  const work = direct ? dir : "/work";
  const solverArgs = [
    "--items", `${work}/items.csv`, "--bins", `${work}/bins.csv`,
    "--objective", "bin-packing", "--cut-thickness", "0",
    "--certificate", `${work}/solution.csv`, "--time-limit", String(SOLVER_TIME_LIMIT_S),
    "--verbosity-level", "0", "--linear-programming-solver", "highs",
  ];
  // Killing the docker client on timeout leaves the container running, so name it and kill it too.
  const container = `solver-${process.pid}-${Date.now()}`;
  const [cmd, args] = direct
    ? ["packingsolver_rectangleguillotine", solverArgs]
    : ["docker", ["run", "--rm", "--name", container, `--memory=${SOLVER_MEMORY}`, `--memory-swap=${SOLVER_MEMORY}`,
        "-v", `${dir}:/work`, SOLVER_IMAGE, ...solverArgs]];

  const started = performance.now();
  try {
    await run(cmd, args, { timeout: PROCESS_TIMEOUT_MS, killSignal: "SIGKILL" });
  } catch (error) {
    if (!direct) await run("docker", ["kill", container]).catch(() => {});
    throw error;
  }
  const ms = Math.round(performance.now() - started);

  return { layout: parseCertificate(await readFile(join(dir, "solution.csv"), "utf8")), ms };
}

// Certificate columns: PLATE_ID,COPIES,NODE_ID,X,Y,WIDTH,HEIGHT,TYPE,CUT,PARENT.
// CUT is the node's depth: depth 0 is the sheet itself, and its TYPE is the sheet type.
// Deeper nodes with TYPE >= 0 are placed items; negative values are the solver's waste,
// residual and branch nodes.
function parseCertificate(csv: string): Layout {
  const [header, ...rows] = csv.trim().split("\n");
  if (header !== "PLATE_ID,COPIES,NODE_ID,X,Y,WIDTH,HEIGHT,TYPE,CUT,PARENT") {
    throw new Error(`Unexpected certificate header: ${header}`);
  }
  const nodes = rows.map((r) => r.split(",").map((v) => (v === "" ? NaN : Number(v))));
  return {
    sheets: nodes.filter((c) => c[8] === 0).map((c) => ({ sheet: c[0], copies: c[1] })),
    placements: nodes
      .filter((c) => c[8] > 0 && c[7] >= 0)
      .map((c) => ({
        sheet: c[0], copies: c[1], item: items[c[7]],
        x: c[3], y: c[4], width: c[5], height: c[6],
      })),
  };
}

// Independent check: every piece is an ordered item at its ordered size (either orientation),
// fits the sheet, overlaps nothing, every ordered item is present, and no more sheets are used
// than reserved. Guillotine-cut checking needs the cut tree; left for the real adapter.
function check({ sheets, placements }: Layout): string[] {
  const problems: string[] = [];
  const name = (p: Placement) => p.item?.id ?? "unknown item";
  for (const p of placements) {
    if (!p.item) {
      problems.push(`unknown item type at (${p.x},${p.y}) on sheet ${p.sheet}`);
    } else if (!((p.width === p.item.width && p.height === p.item.height) ||
                 (p.width === p.item.height && p.height === p.item.width))) {
      problems.push(`${p.item.id} at (${p.x},${p.y}) is ${p.width} × ${p.height}, ordered ${p.item.width} × ${p.item.height}`);
    }
    if (p.x < 0 || p.y < 0 || p.x + p.width > sheet.width || p.y + p.height > sheet.height) {
      problems.push(`${name(p)} at (${p.x},${p.y}) leaves the sheet`);
    }
  }
  for (const [i, a] of placements.entries()) {
    for (const b of placements.slice(i + 1)) {
      if (a.sheet === b.sheet && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
        problems.push(`${name(a)} and ${name(b)} overlap on sheet ${a.sheet}`);
      }
    }
  }
  for (const item of items) {
    const count = placements.filter((p) => p.item === item).reduce((n, p) => n + p.copies, 0);
    if (count !== item.copies) problems.push(`${item.id}: ${count} placed, ${item.copies} ordered`);
  }
  const total = sheets.reduce((n, s) => n + s.copies, 0);
  if (total > sheet.copies) problems.push(`${total} sheets used, ${sheet.copies} reserved`);
  return problems;
}

const { layout, ms } = await solve(process.argv.includes("--direct"));
console.log(JSON.stringify({ wallClockMs: ms, ...layout, placements: layout.placements.map((p) => ({ ...p, item: p.item?.id })) }, null, 2));
const problems = check(layout);
console.log(problems.length ? `CHECK FAILED:\n- ${problems.join("\n- ")}` : "CHECK PASSED");
process.exitCode = problems.length ? 1 : 0;
