import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type BriefValues, fillBrief } from '../scripts/agents/brief.ts';

/**
 * The worker brief (#229): brief.md filled for one run. It must carry the repo rules, keep the
 * worker in its slot, and never go out with a hole in it.
 */
const template = readFileSync(new URL('../scripts/agents/brief.md', import.meta.url), 'utf8');
const values: BriefValues = {
  worker: 'fl-s1-154',
  issue: 154,
  title: 'test: live gateway paths',
  slot: 1,
  worktree: '/w/shearpath-s1',
  branch: 'test/154-live-gateway-paths',
  proxyPort: 8430,
  nextPort: 8431,
  postgresPort: 5430,
  tools: '/w/shearpath-229/scripts/agents',
  root: '/w/shearpath-229',
  main: '/w/shearpath',
  run: '/state/runs/s1-154',
  reportTo: 'orchestrator-shearpath',
};

describe('the brief template', () => {
  const brief = fillBrief(template, values);

  it('names the worker, the issue, the slot, its ports and branch', () => {
    expect(brief).toContain('You are fl-s1-154, a Shearpath worker on HOME-AEK, working issue #154: test: live gateway paths.');
    expect(brief).toContain('web on http://127.0.0.1:8430, web-next on http://127.0.0.1:8431, Postgres on 127.0.0.1:5430');
    expect(brief).toContain('on branch `test/154-live-gateway-paths`');
  });

  it('carries the repo rules', () => {
    expect(brief).toContain('`gh pr create --base staging`, with a Conventional Commits title');
    expect(brief).toContain('starts with "Closes #154"');
    expect(brief).toContain('Never merge. Never push to staging or main.');
    expect(brief).toContain('Never touch another slot (shearpath-s*), the main checkout (/w/shearpath) or the main stack (8420/8421/5420).');
    expect(brief).toContain('defaults to 8420, the user');
  });

  it('keeps every stack command in the slot', () => {
    expect(brief).toContain('`bash /w/shearpath-229/scripts/agents/slot.sh run 1 -- pnpm test:e2e`');
    expect(brief).toContain('never run them bare');
    expect(brief).toContain('Of the MCP tools, use only Playwright (`mcp__playwright__*`), and only against your slot\'s ports. Never call any other connector');
  });

  it('has the migration lock, the check before the PR, and the decision protocol', () => {
    expect(brief).toContain('claim the migration lock: `bash /w/shearpath-229/scripts/agents/migration.sh claim 1 154`');
    expect(brief).toContain('run `bash /w/shearpath-229/scripts/agents/migration.sh check 1`');
    expect(brief).toContain('Write the question, the options and your recommendation to /state/runs/s1-154/question.md.');
    expect(brief).toContain('gh issue edit 154 --add-label needs-decision');
    expect(brief).toContain('Send the same question to orchestrator-shearpath with SendMessage, then end your turn and wait.');
  });

  it('leaves out the parts for a parent, a held lock, an answer and extras when there are none', () => {
    expect(brief).not.toContain('part of #');
    expect(brief).not.toContain('the runner already holds the migration lock');
    expect(brief).not.toContain('Resumed with an answer');
    expect(brief).not.toContain('## Also');
    expect(brief).not.toMatch(/\{\{|\}\}/);
  });

  it('fills those parts when they apply', () => {
    const resumed = fillBrief(template, { ...values, parent: 208, migration: true, answer: 'Use option (a).', extra: 'Simulate a decision.' });
    expect(resumed).toContain('working issue #154: test: live gateway paths (part of #208).');
    expect(resumed).toContain('starts with "Part of #208, closes #154"');
    expect(resumed).toContain('This ticket is labelled `migration`: the runner already holds the migration lock for slot 1.');
    expect(resumed).not.toContain('claim the migration lock:');
    expect(resumed).toContain('## Resumed with an answer');
    expect(resumed).toContain('Use option (a).');
    expect(resumed).toContain('## Also\nSimulate a decision.');
  });
});

describe('fillBrief', () => {
  it('refuses a value the template uses but the run lacks', () => {
    const without: Partial<BriefValues> = { ...values };
    delete without.reportTo;
    expect(() => fillBrief(template, without as BriefValues)).toThrow('no value for {{reportTo}}');
  });

  it('refuses a section for a name it doesn’t know, and stray braces', () => {
    expect(() => fillBrief('{{#nope}}x{{/nope}}', values)).toThrow('no value for {{nope}}');
    expect(() => fillBrief('a {{issue} b', values)).toThrow('unmatched');
  });

  it('passes braces inside values through untouched (a Vue title, a GitHub Actions expression)', () => {
    const brief = fillBrief(template, { ...values, title: 'fix: {{ count }} renders raw', answer: 'Use ${{ secrets.X }} and {{#parent}}.' });
    expect(brief).toContain('working issue #154: fix: {{ count }} renders raw.');
    expect(brief).toContain('Use ${{ secrets.X }} and {{#parent}}.');
  });

  it('shows {{#x}} when x is set and {{^x}} when it isn’t', () => {
    expect(fillBrief('{{#parent}}P{{/parent}}{{^parent}}N{{/parent}}', values)).toBe('N');
    expect(fillBrief('{{#parent}}P{{parent}}{{/parent}}{{^parent}}N{{/parent}}', { ...values, parent: 7 })).toBe('P7');
  });
});
