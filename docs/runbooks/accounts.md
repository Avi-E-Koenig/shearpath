# Accounts: the first administrator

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
