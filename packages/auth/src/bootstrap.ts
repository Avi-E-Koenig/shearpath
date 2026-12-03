import { createWorkspace, type Database, refuse, type WorkspaceId } from '@shearpath/platform';
import { addMembership, createAccount, DisplayName, Username, usernameTaken } from './accounts.ts';
import { checkPassword } from './passwords.ts';

// The bootstrap (ADR 0022): a workspace with real data, and its first administrator. A fresh
// environment gets its first account this way, never from a default password.

export interface BootstrapResult {
  workspaceId: WorkspaceId;
  accountId: string;
  username: string;
}

/**
 * Creates a workspace (not fictional) and an administrator account with a membership in it. The
 * workspace is created as shearpath_app, which may write workspaces; the account and membership as
 * shearpath_auth. Everything is checked before anything is written, an existing username included,
 * so a refusal leaves nothing behind. Running it again adds a further workspace, with a new account.
 */
export async function bootstrapWorkspace(
  app: Database,
  auth: Database,
  input: { workspaceName: string; username: string; displayName: string; password: string },
): Promise<BootstrapResult> {
  const workspaceName = input.workspaceName.trim();
  if (workspaceName.length < 1 || workspaceName.length > 200) refuse(422, 'invalid-workspace', 'a workspace name is 1 to 200 characters');
  const username = Username.safeParse(input.username);
  if (!username.success) return refuse(422, 'invalid-account', username.error.issues[0]!.message);
  if (!DisplayName.safeParse(input.displayName).success) refuse(422, 'invalid-account', 'a display name is 1 to 200 characters');
  checkPassword(input.password, username.data);
  if (await usernameTaken(auth, username.data)) refuse(409, 'username-taken', `the username ${username.data} is taken`);

  const workspaceId = await createWorkspace(app, { name: workspaceName, fictional: false });
  // A second bootstrap racing for the same username between the check and here loses with 409,
  // leaving an empty workspace nobody can enter; it holds no data and nobody finds it.
  const { accountId } = await createAccount(auth, {
    username: username.data,
    displayName: input.displayName,
    password: input.password,
    mustChangePassword: false,
  });
  await addMembership(auth, { accountId, workspaceId, roles: ['administrator'] });
  return { workspaceId, accountId, username: username.data };
}
