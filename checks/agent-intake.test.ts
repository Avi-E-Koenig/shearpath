import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXCLUDING, mentionsMigration, type RestBlocker, type RestIssue, startable } from '../scripts/agents/intake.ts';

/**
 * What can start now (#228): open `ready-for-agent` issues, none of the excluding labels, not a
 * parent spec, every native blocker closed; oldest first, each with its parent and a migration hint.
 */
const live = JSON.parse(readFileSync(new URL('fixtures/agent-intake-live.json', import.meta.url), 'utf8')) as {
  issues: RestIssue[];
  blockedBy: Record<number, RestBlocker[]>;
};

const issue = (number: number, fields: Partial<RestIssue> = {}): RestIssue => ({
  number,
  title: `Ticket ${number}`,
  body: '',
  state: 'open',
  labels: [{ name: 'ready-for-agent' }],
  parent_issue_url: null,
  sub_issues_summary: { total: 0 },
  ...fields,
});
const numbers = (result: ReturnType<typeof startable>) => result.startable.map((ticket) => ticket.number);

describe('startable, against the live repo as recorded on 2026-12-06', () => {
  const result = startable(live.issues, live.blockedBy);

  it('lists the unblocked tickets, oldest first, with their parents', () => {
    expect(numbers(result)).toEqual([123, 124, 125, 129, 154, 216, 225, 228]);
    expect(result.startable.find((ticket) => ticket.number === 216)?.parent).toBe(208);
    expect(result.startable.find((ticket) => ticket.number === 228)?.parent).toBe(226);
    expect(result.startable.find((ticket) => ticket.number === 123)?.parent).toBeUndefined();
  });

  it('skips the parent specs and the blocked tickets, saying why', () => {
    expect(result.skipped.map(({ number, reasons }) => [number, reasons])).toEqual([
      [208, ['parent spec']],
      [226, ['parent spec']],
      [229, ['blocked by #228']],
      [230, ['blocked by #229']],
    ]);
  });
});

describe('startable', () => {
  it('starts a ticket only when every blocker is closed', () => {
    const issues = [issue(1), issue(2), issue(3)];
    const result = startable(issues, { 1: [{ number: 9, state: 'closed' }], 2: [{ number: 8, state: 'closed' }, { number: 7, state: 'open' }] });
    expect(numbers(result)).toEqual([1, 3]);
    expect(result.skipped).toEqual([{ number: 2, title: 'Ticket 2', reasons: ['blocked by #7'] }]);
  });

  it.each(Object.keys(EXCLUDING))('skips a ready ticket labelled %s', (label) => {
    const result = startable([issue(1, { labels: [{ name: 'ready-for-agent' }, { name: label }] }), issue(2)], {});
    expect(numbers(result)).toEqual([2]);
    expect(result.skipped[0]!.reasons).toEqual([`${label}: ${EXCLUDING[label]}`]);
  });

  it('skips closed issues, issues not ready-for-agent, and pull requests', () => {
    const result = startable([issue(1, { state: 'closed' }), issue(2, { labels: [{ name: 'enhancement' }] }), issue(3, { pull_request: {} }), issue(4)], {});
    expect(numbers(result)).toEqual([4]);
    expect(result.skipped.map((skipped) => [skipped.number, skipped.reasons])).toEqual([
      [1, ['closed']],
      [2, ['not ready-for-agent']],
    ]);
  });

  it('never starts a parent spec, whatever its sub-issues’ state', () => {
    const result = startable([issue(1, { sub_issues_summary: { total: 3 } }), issue(2, { parent_issue_url: 'https://api.github.com/repos/o/r/issues/1' })], {});
    expect(numbers(result)).toEqual([2]);
    expect(result.startable[0]!.parent).toBe(1);
  });

  it('gives every reason that applies', () => {
    const result = startable([issue(1, { labels: [{ name: 'ready-for-agent' }, { name: 'agent:running' }], sub_issues_summary: { total: 1 } })], { 1: [{ number: 5, state: 'open' }] });
    expect(result.skipped[0]!.reasons).toEqual(['agent:running: a worker is on it', 'parent spec', 'blocked by #5']);
  });

  it('orders by issue number whatever the input order, and reads labels given as strings', () => {
    expect(numbers(startable([issue(30), issue(4, { labels: ['ready-for-agent'] }), issue(12)], {}))).toEqual([4, 12, 30]);
  });

  it('marks a ticket labelled migration, and only warns about an unlabelled one that mentions a migration', () => {
    const result = startable(
      [
        issue(1, { title: 'Add a column', body: 'A new migration in db/migrations.' }),
        issue(2, { title: 'Schema: index orders' }),
        issue(3, { body: 'Nothing like that.' }),
        issue(4, { body: null }),
        issue(5, { labels: [{ name: 'ready-for-agent' }, { name: 'migration' }], body: 'Record solve timings.' }),
      ],
      {},
    );
    expect(result.startable.map((ticket) => [ticket.number, ticket.migration])).toEqual([
      [1, 'mentioned'],
      [2, 'mentioned'],
      [3, false],
      [4, false],
      [5, 'labelled'],
    ]);
  });
});

describe('mentionsMigration', () => {
  it.each([
    ['a DDL change', true],
    ['migrate the table', true],
    ['two migrations', true],
    ['see db/migrations/2026.sql', true],
    ['immigration law', false],
    ['the schematic', false],
    ['nothing here', false],
  ])('%j → %s', (text, expected) => {
    expect(mentionsMigration(text)).toBe(expected);
  });
});
