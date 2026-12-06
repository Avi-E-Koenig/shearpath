// What can start now (#226, #228): a pure filter over the GitHub REST JSON of the open
// `ready-for-agent` issues and each one's native blocked-by list. Unit-tested against recorded
// fixtures in checks/agent-intake.test.ts; scripts/agents/startable.ts fetches the JSON and prints.

/** The fields read from `GET /repos/{owner}/{repo}/issues` (one element). */
export type RestIssue = {
  number: number;
  title: string;
  body?: string | null;
  state: string;
  labels: ({ name: string } | string)[];
  pull_request?: unknown;
  parent_issue_url?: string | null;
  sub_issues_summary?: { total: number } | null;
};

/** The fields read from `GET /repos/{owner}/{repo}/issues/{n}/dependencies/blocked_by` (one element). */
export type RestBlocker = { number: number; state: string };

export type Ticket = {
  number: number;
  title: string;
  /** The parent spec's number, from native sub-issues. */
  parent?: number;
  /**
   * `labelled`: the triage label `migration`, so the ticket takes the migration lock at start.
   * `mentioned`: no label, but the title or body mentions a migration or schema change: a warning to
   * check the ticket, not a guard. `false`: neither.
   */
  migration: 'labelled' | 'mentioned' | false;
};

export type Skipped = { number: number; title: string; reasons: string[] };

/** A ticket is only started from this label. */
export const READY = 'ready-for-agent';
/** The triage label for a ticket that changes the schema (#226's migration guards). */
export const MIGRATION_LABEL = 'migration';
/** Labels that keep a ready ticket from starting, and why. */
export const EXCLUDING: Readonly<Record<string, string>> = {
  'needs-decision': 'waiting on a decision',
  'agent:running': 'a worker is on it',
  'agent:failed': 'a worker failed on it',
  'needs-triage': 'not triaged',
  'ready-for-human': 'for a human',
};

const MIGRATION = /\b(migrations?|migrate[sd]?|schema|DDL)\b|db\/migrations/i;
export const mentionsMigration = (text: string) => MIGRATION.test(text);

const labelNames = (issue: RestIssue) => issue.labels.map((label) => (typeof label === 'string' ? label : label.name));
const parentOf = (issue: RestIssue) => {
  const match = issue.parent_issue_url?.match(/\/issues\/(\d+)$/);
  return match ? Number(match[1]) : undefined;
};

/**
 * The startable tickets, oldest first, and every other issue with why it was skipped. Startable:
 * an open issue (not a pull request) labelled `ready-for-agent`, with none of the excluding labels,
 * no native sub-issues (a parent spec is worked through its tickets), and every blocker closed.
 * A missing blocked-by list counts as no blockers.
 */
export function startable(issues: readonly RestIssue[], blockedBy: Readonly<Record<number, readonly RestBlocker[]>>): { startable: Ticket[]; skipped: Skipped[] } {
  const result: { startable: Ticket[]; skipped: Skipped[] } = { startable: [], skipped: [] };
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    if (issue.pull_request) continue;
    const labels = labelNames(issue);
    const reasons: string[] = [];
    if (issue.state !== 'open') reasons.push(issue.state);
    if (!labels.includes(READY)) reasons.push(`not ${READY}`);
    for (const label of labels) if (EXCLUDING[label]) reasons.push(`${label}: ${EXCLUDING[label]}`);
    if ((issue.sub_issues_summary?.total ?? 0) > 0) reasons.push('parent spec');
    const open = (blockedBy[issue.number] ?? []).filter((blocker) => blocker.state !== 'closed').map((blocker) => `#${blocker.number}`);
    if (open.length) reasons.push(`blocked by ${open.join(', ')}`);
    if (reasons.length) {
      result.skipped.push({ number: issue.number, title: issue.title, reasons });
    } else {
      const parent = parentOf(issue);
      const migration = labels.includes(MIGRATION_LABEL) ? 'labelled' : mentionsMigration(`${issue.title}\n${issue.body ?? ''}`) ? 'mentioned' : false;
      result.startable.push({ number: issue.number, title: issue.title, ...(parent ? { parent } : {}), migration });
    }
  }
  return result;
}
