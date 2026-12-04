// `pnpm auth:bootstrap <env> --workspace <name> --username <username> --display-name <name>`: a
// workspace with real data and its first administrator (ADR 0022), in the api image. The workspace
// is written as shearpath_app, the account and membership as shearpath_auth. The password is asked
// for on the terminal, twice, without echo: never an argument, an environment variable or a pipe.
import { bootstrapWorkspace } from '@shearpath/auth';
import { DomainRefusal, loadDatabaseConfig, openDatabase } from '@shearpath/platform';
import { parseArgs } from 'node:util';
import { loadAuthDatabaseConfig } from '../database.ts';

const usage = 'usage: pnpm auth:bootstrap <env> --workspace <name> --username <username> --display-name <name>';
const { values } = parseArgs({
  options: { workspace: { type: 'string' }, username: { type: 'string' }, 'display-name': { type: 'string' } },
  strict: true,
});
if (!values.workspace || !values.username || !values['display-name']) {
  console.error(usage);
  process.exit(2);
}
if (!process.stdin.isTTY) {
  console.error('the password is asked for on a terminal: run this command interactively');
  process.exit(2);
}

/**
 * Reads lines from the terminal without echoing them. Ctrl-C aborts. One reader for both prompts:
 * pasted input can arrive as one chunk holding both lines, and the second must not be lost.
 */
function hiddenLines(): { ask: (prompt: string) => Promise<string>; close: () => void } {
  const stdin = process.stdin;
  const lines: string[] = [];
  const waiting: ((line: string) => void)[] = [];
  let typed = '';
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.on('data', (chunk: string) => {
    for (const char of chunk) {
      if (char === '\u0003') {
        stdin.setRawMode(false);
        process.stdout.write('\n');
        process.exit(130);
      } else if (char === '\r' || char === '\n') {
        process.stdout.write('\n');
        const next = waiting.shift();
        if (next) next(typed);
        else lines.push(typed);
        typed = '';
      } else if (char === '\u007f' || char === '\b') {
        typed = [...typed].slice(0, -1).join('');
      } else {
        typed += char;
      }
    }
  });
  stdin.resume();
  return {
    ask: (prompt) => {
      process.stdout.write(prompt);
      const line = lines.shift();
      return line === undefined ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve(line);
    },
    close: () => {
      stdin.setRawMode(false);
      stdin.pause();
    },
  };
}

const terminal = hiddenLines();
const password = await terminal.ask(`password for ${values.username}: `);
const again = await terminal.ask('again: ');
terminal.close();
if (again !== password) {
  console.error('the passwords differ; nothing was created');
  process.exit(1);
}

const app = await openDatabase(loadDatabaseConfig());
const auth = await openDatabase(loadAuthDatabaseConfig());
try {
  const created = await bootstrapWorkspace(app, auth, {
    workspaceName: values.workspace,
    username: values.username,
    displayName: values['display-name'],
    password,
  });
  console.log(`created workspace ${created.workspaceId} (${values.workspace.trim()}) and its administrator ${created.username}`);
} catch (error) {
  if (!(error instanceof DomainRefusal)) throw error;
  console.error(`refused, nothing was created: ${error.refusal.detail}`);
  process.exitCode = 1;
} finally {
  await Promise.all([app.end(), auth.end()]);
}
