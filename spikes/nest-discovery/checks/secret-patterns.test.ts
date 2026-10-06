import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Secret scanners (GitGuardian on every pull request) match the *shape* of a secret, not its use:
 * a word after a password key reads as its value. So no tracked file may contain one, even when
 * the "value" is an error message or a variable name (ADR 0021). This guard fails `pnpm check`
 * before a pull request would trip the scanner.
 */

const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !/(^|\/)pnpm-lock\.yaml$|\.(png|jpe?g|gif|pdf|ico|zip|gz)$/.test(f));

const SECRET_NAME = String.raw`[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*`;

const rules: { name: string; pattern: RegExp; allowed?: (value: string) => boolean }[] = [
  {
    // A shell default-or-fail expansion of a secret variable with a message: the message reads as the value.
    name: 'message after a secret variable',
    pattern: new RegExp(String.raw`\$\{${SECRET_NAME}:\?([^}]+)\}`),
  },
  {
    // A secret name at the start of a line, assigned anything but a variable or an empty string.
    name: 'literal assigned to a secret name',
    pattern: new RegExp(String.raw`^\s*(?:export\s+)?["']?${SECRET_NAME}["']?\s*[:=]\s*(\S.*)$`),
    allowed: (value) => /^["']?\$/.test(value) || /^(""|'')$/.test(value),
  },
  {
    // A URL with a user and a password before the host, unless the password is a variable or masked.
    name: 'credentials in a URL',
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/@:$'"`]+:([^\s/@'"`]+)@/,
    allowed: (value) => value.startsWith('$') || /^\*+$/.test(value),
  },
  {
    // SQL's PASSWORD keyword followed by a quoted string, or by a psql variable, which looks the same.
    name: 'quoted value after PASSWORD in SQL',
    pattern: /\bPASSWORD\s+:?'([^']*)'/,
  },
];

describe('no secret-shaped text in tracked files (ADR 0021)', () => {
  it('finds none', () => {
    const findings: string[] = [];
    for (const file of tracked) {
      let text: string;
      try {
        text = readFileSync(`${repoRoot}/${file}`, 'utf8');
      } catch {
        continue; // deleted in the working tree
      }
      if (text.includes('\0')) continue; // binary
      text.split('\n').forEach((line, i) => {
        for (const rule of rules) {
          const match = rule.pattern.exec(line);
          if (match && !rule.allowed?.(match[1]!.trim())) findings.push(`${file}:${i + 1}: ${rule.name}: ${line.trim()}`);
        }
      });
    }
    expect(findings).toEqual([]);
  });
});
