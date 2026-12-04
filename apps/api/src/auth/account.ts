// `pnpm auth:account <env> disable|delete --username <username>`: host commands on an account
// (#184, ADR 0022), in the api image, as shearpath_auth. Disabling stops it everywhere at once;
// deleting removes it, and asks for the username again on the terminal first. Neither is an
// endpoint: no workspace's administrator reaches beyond their workspace.
import { deleteAccount, disableAccount } from '@shearpath/auth';
import { DomainRefusal, openDatabase } from '@shearpath/platform';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { loadAuthDatabaseConfig } from '../database.ts';

const usage = 'usage: pnpm auth:account <env> disable|delete --username <username>';
const { values, positionals } = parseArgs({ options: { username: { type: 'string' } }, allowPositionals: true, strict: true });
const [command] = positionals;
if ((command !== 'disable' && command !== 'delete') || positionals.length !== 1 || !values.username) {
  console.error(usage);
  process.exit(2);
}
const username = values.username;

if (command === 'delete') {
  if (!process.stdin.isTTY) {
    console.error('deleting asks for the username again on a terminal: run this command interactively');
    process.exit(2);
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await terminal.question(`delete the account ${username} for good? type its username again: `);
  terminal.close();
  if (typed.trim() !== username) {
    console.error('the usernames differ; nothing was deleted');
    process.exit(1);
  }
}

const auth = await openDatabase(loadAuthDatabaseConfig());
try {
  const result = command === 'disable' ? await disableAccount(auth, username) : await deleteAccount(auth, username);
  const done = command === 'disable' ? 'disabled' : 'deleted';
  console.log(`${done} ${username} (${result.accountId}): ${result.revoked.length} session(s) ended, member of ${result.workspaces.length} workspace(s)`);
  if (result.revoked.length > 0) console.log('their open live connections were disconnected on every api replica');
  for (const workspaceId of result.withoutAdministrator) console.warn(`warning: workspace ${workspaceId} has no administrator able to sign in now`);
} catch (error) {
  if (!(error instanceof DomainRefusal)) throw error;
  console.error(`refused, nothing changed: ${error.refusal.detail}`);
  process.exitCode = 1;
} finally {
  await auth.end();
}
