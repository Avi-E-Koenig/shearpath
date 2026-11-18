#!/usr/bin/env node
// A stand-in for PackingSolver, for the runner's tests: it prints the solver's log at verbosity 1
// and writes the demo's certificate, as FAKE_SOLVER tells it to.
//   improve-then-hang  one improvement and a certificate, then nothing, forever
//   finish             one improvement and a certificate, then "Final statistics" and exit 0
//   crash              one improvement and a certificate, then exit 139
//   torn               half a certificate, then exit 139: a crash mid-write
//   nothing            no improvement, until its --time-limit, then "Final statistics" and exit 0
import { readFileSync, writeFileSync } from 'node:fs';

const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const mode = process.env.FAKE_SOLVER;
const certificate = readFileSync(new URL('../../../packages/solver-adapter/precomputed/two-order-demo/certificate.csv', import.meta.url), 'utf8');
const header = '\n        Time    Bins  Full waste (%)                         Comment\n        ----    ----  --------------                         -------\n';
const final = '\nFinal statistics\n----------------\nTime (s):              0.1\n';

process.stdout.write(header);
if (mode === 'nothing') {
  setTimeout(() => {
    process.stdout.write(final);
    process.exit(0);
  }, Number(arg('--time-limit')) * 1000);
} else if (mode === 'torn') {
  writeFileSync(arg('--certificate'), certificate.slice(0, certificate.length / 2));
  process.exit(139);
} else {
  writeFileSync(arg('--certificate'), certificate);
  process.stdout.write('       0.050       2            3.33\n');
  if (mode === 'finish') {
    process.stdout.write(final);
    process.exit(0);
  }
  if (mode === 'crash') process.exit(139);
  setInterval(() => {}, 1000);
}
