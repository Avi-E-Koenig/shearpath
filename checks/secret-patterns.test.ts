import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Secret scanners (GitGuardian on every pull request) match the *shape* of a secret, not its use:
 * a word after a password key reads as its value. So no tracked file may contain one, even when
 * the "value" is an error message or a variable name (ADR 0021). This guard fails `pnpm check`
 * before a pull request would trip the scanner. It reports where, never what: a real secret it
 * finds must not end up in test output or build logs.
 */

const SECRET_NAME = String.raw`[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*`;

const rules: { name: string; pattern: RegExp; allowed?: (value: string) => boolean }[] = [
  {
    // A shell default-or-fail expansion of a secret variable with a message: the message reads as the value.
    name: 'message after a secret variable',
    pattern: new RegExp(String.raw`\$\{${SECRET_NAME}:\?([^}]+)\}`, 'g'),
  },
  {
    // A secret name at the start of a line, assigned anything but a variable or an empty string.
    name: 'literal assigned to a secret name',
    pattern: new RegExp(String.raw`^\s*(?:export\s+)?["']?${SECRET_NAME}["']?\s*[:=]\s*(\S.*)$`, 'g'),
    allowed: (value) => /^["']?\$/.test(value) || /^(""|'')$/.test(value),
  },
  {
    // A URL with a user and a password before the host, unless the password is a variable or masked.
    name: 'credentials in a URL',
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/@:$'"`]+:([^\s/@'"`]+)@/g,
    allowed: (value) => value.startsWith('$') || /^\*+$/.test(value),
  },
  {
    // SQL's PASSWORD keyword followed by a quoted string, or by a psql variable, which looks the same.
    name: 'quoted value after PASSWORD in SQL',
    pattern: /\bPASSWORD\s+:?'([^']*)'/g,
  },
];

/**
 * Every secret-shaped match in `text`, as `file:line:column: rule`. Each match is judged on its
 * own, so an allowed one doesn't hide a forbidden one later on the same line.
 */
function scanText(file: string, text: string): string[] {
  const findings: string[] = [];
  text.split('\n').forEach((line, i) => {
    for (const rule of rules) {
      for (const match of line.matchAll(rule.pattern)) {
        if (!rule.allowed?.(match[1]!.trim())) findings.push(`${file}:${i + 1}:${match.index! + 1}: ${rule.name}`);
      }
    }
  });
  return findings;
}

describe('no secret-shaped text in tracked files (ADR 0021)', () => {
  it('finds none', () => {
    const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
      .split('\0')
      .filter((f) => f && !/(^|\/)pnpm-lock\.yaml$|\.(png|jpe?g|gif|pdf|ico|zip|gz)$/.test(f));
    const findings: string[] = [];
    for (const file of tracked) {
      let text: string;
      try {
        text = readFileSync(`${repoRoot}/${file}`, 'utf8');
      } catch {
        continue; // deleted in the working tree
      }
      if (!text.includes('\0')) findings.push(...scanText(file, text)); // skip binaries
    }
    expect(findings).toEqual([]);
  });
});

describe('the scanner itself', () => {
  // Fixtures are assembled at runtime, so this file holds none of the shapes it forbids.
  const scheme = ['post', 'gres'].join('');
  const synthetic = ['not', 'a', 'real', 'secret', '7f3a'].join('-');
  const url = (secret: string) => `${scheme}://app:${secret}@db.local:5432/app`;
  const variable = ['$', '{APP_DB_PASSWORD}'].join('');

  it('reports where a secret is, never the secret', () => {
    const findings = scanText('fixture.env', `first line\n  conn = "${url(synthetic)}"`);
    expect(findings).toEqual(['fixture.env:2:11: credentials in a URL']);
    expect(findings.join('\n')).not.toContain(synthetic);
  });

  it('judges each match on a line separately', () => {
    expect(scanText('f', url(variable))).toEqual([]);
    const line = `${url(variable)} ${url(synthetic)}`;
    expect(scanText('f', line)).toEqual([`f:1:${line.lastIndexOf(scheme) + 1}: credentials in a URL`]);
  });
});
