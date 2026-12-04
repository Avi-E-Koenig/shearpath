# Auth

Who may act, and as whom: accounts, their memberships in workspaces, sessions, and signing in ([ADR 0022](../../adr/0022-self-hosted-accounts-and-sessions.md)). Code: `packages/auth`, schema `auth`.

## Language

**Account**:
A person's login in one environment: a username, a display name and a password. It holds no roles by itself.
_Avoid_: User, login, profile

**Username**:
An account's unique name in the environment, lowercase and compared without case.
_Avoid_: Login name, email

**Display name**:
The name actions record beside the role, up to 100 characters.
_Avoid_: Full name, nickname

**Membership**:
An account's place in one workspace, with one or more roles there.
_Avoid_: Assignment, access, seat

**Administrator**:
The role that manages its workspace's members; it has no business view.
_Avoid_: Admin user, owner, superuser

**Session**:
A server-side sign-in, named by an opaque cookie: one account (none in demo mode), one workspace (none while picking one), and whether the device is shared.
_Avoid_: Login, token, JWT

**Shared device**:
A device several people use; its sessions end after 15 idle minutes. Assumed unless the person says otherwise.
_Avoid_: Kiosk, public computer

**Temporary password**:
A password an administrator set, shown once; until the person replaces it, the session may do nothing else.
_Avoid_: Initial password, reset code, one-time password

**Acting role**:
The one role a request acts in, out of those its session holds.
_Avoid_: Current role, active role, user type

**Throttling**:
Refusing sign-in attempts for a while after too many failures, per username and per address; never a permanent lock.
_Avoid_: Lockout, rate limiting, ban

**Demo mode**:
The open demo: every visitor gets a session in the demo workspace holding the four business roles, with the role switch. Prod refuses it.
_Avoid_: Guest mode, anonymous access

**Bootstrap**:
The host command that creates a workspace and its first administrator, asking for the password at a terminal.
_Avoid_: Seed, setup, install

**Host command**:
A command run by whoever operates the environment, not by any workspace's administrator: bootstrap, disable or delete an account.
_Avoid_: Admin command, super-admin action
