# Accounts: the first administrator, members, and host commands

Creates a workspace with real data and its first administrator ([ADR 0022](../adr/0022-self-hosted-accounts-and-sessions.md)). An environment never gets an account any other way until an administrator makes more. Works in every environment, prod included; the workspace is not fictional, so `db:reset` never retires it.

## Before

- The stack is built and migrated, with `20261203180000_auth_accounts` applied ([migrations runbook](migrations.md)).
- `AUTH_DB_PASSWORD` is set, and the cluster bootstrap ran with it, so `shearpath_auth` can log in. Staging and prod get it from `scripts/github-env-init.sh <env>` ([ADR 0021](../adr/0021-secrets-from-the-environment.md)).

## Run it

On the host of the environment, in a terminal:

```bash
pnpm auth:bootstrap staging --workspace 'Acme Sheet Metal' --username ada.admin --display-name 'Ada Admin'
```

It asks for the password twice, without echo. It reads it from the terminal only, never from an argument, an environment variable or a pipe; run from a pipe it stops before asking.

- Usernames are 3 to 64 characters: lowercase letters, digits, `.`, `_` and `-`, starting and ending with a letter or digit. They are stored lowercase, so `Ada.Admin` is `ada.admin`, and are unique in the environment.
- Passwords are 12 to 128 characters, with no composition rules, and not the username.
- It prints the new workspace's id. The administrator need not change the password at first sign-in: they chose it.

## Refusals

Nothing is created when it refuses:

- `the username … is taken`: in any case. Pick another; the command never changes an existing account.
- `a password has at least 12 characters`, `… at most 128 …`, `a password may not be the username`.
- `the passwords differ`.

## Again

Running it again with a new username adds a further workspace with its own administrator. An administrator of one workspace gets no role in another this way.

## Signing in

The administrator signs in on the web app's sign-in page, which the app shows out of demo mode (prod) to anyone without a live session. Staging and local runs are in demo mode, where accounts can still sign in through `POST /api/v1/session/sign-in`. "This is a shared device" is ticked by default: such a session ends after `SESSION_IDLE_MINUTES` (15) unused. Every session ends `SESSION_MAX_AGE_HOURS` (12) after sign-in. An account in several workspaces picks one after the password, and switches between them from the header without typing it again. An account given a temporary password must choose its own before anything else. Changing a password signs the account out everywhere else.

Failed sign-ins are throttled (#181), in Postgres so every api replica agrees. After `SIGN_IN_ACCOUNT_FAILURES` (5) failures for a username within `SIGN_IN_WINDOW_MINUTES` (15), its attempts are refused with 429 for `SIGN_IN_BASE_DELAY_SECONDS` (60), doubling with each further failure up to `SIGN_IN_MAX_DELAY_MINUTES` (15). Refused attempts aren't counted and nothing locks for good: someone locked out waits, at most 15 minutes. Signing in, or changing the password, with the right password clears the account's failures; an address's failures are never cleared by a success, only by age. An address is refused after `SIGN_IN_ADDRESS_FAILURES` (30) failures in the window, until older ones age out. A wrong current password at a password change counts as a failure too. Unknown usernames are throttled exactly like real ones. The client's address is the one the proxy forwards: set `TRUST_PROXY_HOPS` to the number of proxies in front of the api (1, the stack's nginx), or every client shares the proxy's address. Attempts are pruned after `SIGN_IN_ATTEMPT_RETENTION_HOURS` (24).

## Managing members (#184)

A workspace's administrator manages its members in the web app's Admin view (choose **administrator** in the role switch), built on the administrator-only endpoints under `/api/v1/admin/members`: list them, create an account with a temporary password, add an existing account by username, change roles, remove a member, and reset a password. They reach only the workspace they are signed in to.

- A temporary password is shown once, in the response that creates the account or resets the password. Hand it to the person; they must choose their own at their next sign-in. Only its hash is kept.
- A role change or removal ends the member's sessions in that workspace at once. A reset ends every session of the account.
- A password reset is refused (`403 account-in-other-workspaces`) for an account that also belongs to a workspace the administrator doesn't administer.
- A workspace always keeps an administrator able to sign in: demoting or removing the last one is refused (`409 last-administrator`). Make someone else administrator first.

## Disabling or deleting an account (host commands)

On the host of the environment:

```bash
pnpm auth:account staging disable --username ada.admin   # everywhere, at once
pnpm auth:account staging delete --username ada.admin    # asks for the username again on the terminal
```

- **Disable** stops the account in every workspace: it can't sign in, and every session ends. Its open live connections drop at once, on every api replica. Its memberships stay. It is never refused, so a compromised administrator can always be stopped; it warns when that leaves a workspace with no administrator able to sign in. There is no command to enable it again yet.
- **Delete** removes the account, its memberships and its sessions, and drops its open live connections at once. What it did stays in history under its user id. It is refused if the account is a workspace's last administrator able to sign in: disable it instead, or have another administrator first.
- Each records an event in every workspace the account belonged to.
