// The startable tickets, now (#228): `pnpm agents:startable [--json] [--record <file>]`. Fetches the
// open `ready-for-agent` issues and each one's native blocked-by list through `gh api`, then
// applies the pure filter in intake.ts. Skipped issues are listed with their reasons, never dropped
// silently. --record saves the raw input, as the test fixtures were made.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { type RestBlocker, type RestIssue, READY, startable } from './intake.ts';

const REPO = process.env.SHEARPATH_REPO ?? 'Avi-E-Koenig/shearpath';

const gh = <T>(path: string): T => JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).flat() as T;

if (import.meta.main) {
  const args = process.argv.slice(2);
  const recordAt = args.includes('--record') ? args[args.indexOf('--record') + 1] : undefined;
  const issues = gh<RestIssue[]>(`repos/${REPO}/issues?state=open&labels=${READY}&per_page=100`).filter((issue) => !issue.pull_request);
  const blockedBy: Record<number, RestBlocker[]> = {};
  for (const issue of issues) blockedBy[issue.number] = gh<RestBlocker[]>(`repos/${REPO}/issues/${issue.number}/dependencies/blocked_by?per_page=100`);
  if (recordAt) {
    const slim = issues.map(({ number, title, body, state, labels, parent_issue_url, sub_issues_summary }) => ({ number, title, body, state, labels: labels.map((label) => (typeof label === 'string' ? { name: label } : { name: label.name })), parent_issue_url, sub_issues_summary: sub_issues_summary ? { total: sub_issues_summary.total } : null }));
    const blockers = Object.fromEntries(Object.entries(blockedBy).map(([number, list]) => [number, list.map(({ number: n, state }) => ({ number: n, state }))]));
    writeFileSync(recordAt, `${JSON.stringify({ recordedAt: new Date().toISOString(), repo: REPO, issues: slim, blockedBy: blockers }, null, 2)}\n`);
  }
  const result = startable(issues, blockedBy);
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.startable.length ? 'Startable, oldest first:' : 'Nothing is startable now.');
    for (const ticket of result.startable) {
      console.log(`  #${ticket.number}${ticket.parent ? ` (part of #${ticket.parent})` : ''}${ticket.migration === 'labelled' ? ' [migration: takes the lock]' : ticket.migration === 'mentioned' ? ' [warning: unlabelled, mentions a migration]' : ''}  ${ticket.title}`);
    }
    if (result.skipped.length) console.log('Skipped:');
    for (const skipped of result.skipped) console.log(`  #${skipped.number}: ${skipped.reasons.join('; ')}  (${skipped.title})`);
  }
}
