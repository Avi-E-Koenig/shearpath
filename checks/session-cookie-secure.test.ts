import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The session cookie is Secure unless a run says otherwise (#199): the api's config defaults it to
 * true, and Compose passes it through only when set (#198), so staging and prod, which never set
 * it, send it Secure; only a local .env, written by `pnpm env:init`, turns it off for plain http on
 * 127.0.0.1.
 */

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('SESSION_COOKIE_SECURE', () => {
  it('defaults to true in the api config, and docker-compose.yml only passes it through', () => {
    expect(read('apps/api/src/config.ts')).toMatch(/^ {4}SESSION_COOKIE_SECURE: flag\('true'\),$/m);
    expect(read('docker-compose.yml')).toMatch(/^ {6}SESSION_COOKIE_SECURE:$/m);
    expect(read('docker-compose.yml')).not.toMatch(/SESSION_COOKIE_SECURE:-/);
  });

  it('is turned off in a local .env by env:init, and a line already there is kept', () => {
    const dir = mkdtempSync(join(tmpdir(), 'env-init-'));
    try {
      // A checkout of its own: env:init asks git whether it is a worktree.
      execFileSync('git', ['init', '--quiet', dir]);
      mkdirSync(join(dir, 'scripts'));
      copyFileSync(new URL('../scripts/env-init.sh', import.meta.url), join(dir, 'scripts/env-init.sh'));
      const run = () => execFileSync('bash', [join(dir, 'scripts/env-init.sh')], { cwd: dir, stdio: 'pipe' });
      run();
      expect(readFileSync(join(dir, '.env'), 'utf8')).toMatch(/^SESSION_COOKIE_SECURE=false$/m);
      // Someone serving the local stack over https sets it true; env:init leaves that alone.
      const env = readFileSync(join(dir, '.env'), 'utf8').replace('SESSION_COOKIE_SECURE=false', 'SESSION_COOKIE_SECURE=true');
      execFileSync('bash', ['-c', `cat > "${join(dir, '.env')}"`], { input: env });
      run();
      const after = readFileSync(join(dir, '.env'), 'utf8');
      expect(after.match(/^SESSION_COOKIE_SECURE=.*$/gm)).toEqual(['SESSION_COOKIE_SECURE=true']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
