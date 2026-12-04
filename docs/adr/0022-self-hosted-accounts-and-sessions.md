---
status: accepted
---
# Prod uses self-hosted accounts and server-side sessions; staging keeps the open demo

People sign in to prod with an account an administrator made for them. Accounts and sessions live in our PostgreSQL, and the browser holds only an opaque session cookie. Staging keeps the public demo with role switching ([ADR 0007](0007-demo-role-switching.md)), behind a demo-mode setting that prod refuses to start with. Both modes produce the same kind of server-side session, so everything after sign-in is one code path. We chose this over an identity provider because the cookie already carries the workspace for REST and WebSockets alike ([ADR 0015](0015-workspace-scoped-data.md)), and the whole stack runs in Docker on a host not yet chosen ([ADR 0008](0008-docker-everywhere-host-deferred.md)).

This settles [#37](https://github.com/Avi-E-Koenig/shearpath/issues/37). It had to be built before prod holds real data; it was built under [#176](https://github.com/Avi-E-Koenig/shearpath/issues/176), and the notes below record what was built.

## What changes from today

Today the cookie holds the workspace id itself, unsigned, and the server takes the role as the browser sends it. That is fine for fictional data and not for real data: whoever knows a workspace id is in that workspace, in any role.

## Sign-in

- **Accounts are made by an administrator.** No public sign-up. The first administrator of an environment is created by a command run on the host, which never has a default password.
- **Passwords first,** hashed with argon2id. Sign-in attempts are throttled per account and per address, and a failure doesn't say whether the account exists. An administrator resets a forgotten password, so no email service is needed at first.
- **Passkeys can be added later** as a second way to start the same session.
- **Shared stations** sign out after a short idle time. Until stations are modeled, the sign-in page asks whether the device is shared, and "shared" is the default. Fast user switching with a PIN waits for the station model ([#114](https://github.com/Avi-E-Koenig/shearpath/issues/114)).

## Sessions

- **The cookie holds a random token** (256 bits), and the database stores only its hash. The cookie is `HttpOnly`, `Secure`, `SameSite=Lax` and host-only.
- **The session row** holds the user (none in demo mode), one workspace, and when it was created, last used, and revoked. It is replaced by a new one at sign-in.
- **Expiry:** 15 minutes idle on a shared device, and 12 hours in total on any device. These are starting values, set by configuration.
- **Sign-out, a password change, a disabled account or a role change** revokes the account's affected sessions at once.
- **State-changing requests** must come from the app's own origin, the check the WebSocket handshake already makes ([ADR 0013](0013-websocket-live-updates.md)).

## Workspaces and roles

- **A membership joins a user to a workspace** with one or more roles. A user may belong to several workspaces. A session is in exactly one, chosen at sign-in; changing workspace starts a new session.
- **The session's workspace sets `app.workspace_id`** for each transaction, as the cookie's does today. Row-level security stays as it is.
- **Roles start as today's four** (planner, warehouse, operator, supervisor), plus an administrator who manages accounts and memberships. The finer functional roles in the vault can split these later.
- **A request still names the role it acts in,** and the server now refuses a role the session doesn't hold. In demo mode a session holds all four and not administrator, so role switching works as before.
- **Each action records the user as its actor,** next to the role. In demo mode the actor is the role's fictional person.

## WebSockets

The gateway's connection middleware resolves the same session cookie and fixes the workspace. `subscribe` checks its role against the session. Revoking or expiring a session disconnects its sockets on every `api` replica, and each subscribe checks the session again.

## Database access

Finding a session or an account happens before any workspace is known, which `shearpath_app` can't do under forced row-level security, by design. A sixth role, `shearpath_auth`, reads and writes the account, membership and session tables and no business table, the same pattern as `shearpath_events` and `shearpath_solver` ([ADR 0020](0020-database-roles-and-forced-rls.md)). The api uses it only for sign-in, session lookup and account management.

*Note 2026-12-03, sessions as built before accounts ([#177](https://github.com/Avi-E-Koenig/shearpath/issues/177)): until `shearpath_auth` exists ([#179](https://github.com/Avi-E-Koenig/shearpath/issues/179)), `shearpath_app` looks sessions up itself. `auth.session` has forced row-level security and one policy for `shearpath_app`: a row is visible, insertable and updatable only when its `token_hash` equals the transaction's `app.session_token_hash`, which the api sets from the cookie. The app can reach only the session whose token it holds and can list none, with no SECURITY DEFINER function. #179 moves these grants to `shearpath_auth`.*

*Note 2026-12-03, accounts as built ([#179](https://github.com/Avi-E-Koenig/shearpath/issues/179)): `shearpath_auth` now holds every grant on `auth.session`, under a policy that shows it every row, and `shearpath_app` has none on the `auth` schema; the token-hash policy is gone. An account (`auth.account`) has a lowercase username unique in the environment, a display name, an argon2id hash (Node's built-in `crypto.argon2`, m=19456 KiB, t=2, p=1), a must-change flag and a disabled time, and no email. A membership gives an account one to five of planner, warehouse, operator, supervisor and administrator in one workspace. `pnpm auth:bootstrap <env>` creates a real workspace and its administrator, reading the password from the terminal only ([runbook](../runbooks/accounts.md)). `GET /session` moves only a demo session after a reset.*

*Note 2026-12-04, sign-in as built ([#180](https://github.com/Avi-E-Koenig/shearpath/issues/180)): `POST /session/sign-in` takes a username, a password and `sharedDevice` (true unless sent false), and opens a new session in the account's one workspace, revoking the browser's previous session. A wrong password and an unknown username are the same `401 sign-in-failed`, with the same argon2id work; only the right password learns `403 account-disabled`, `403 no-workspace` or `409 workspace-choice-required` (several workspaces: the picker comes with #182). `POST /session/sign-out` revokes the session and disconnects its sockets on every replica through a per-session Socket.IO room; a gateway check every `LIVE_SESSION_CHECK_SECONDS` (30) disconnects sockets whose session expired, idled out or whose account was disabled, and each subscribe checks the session again. A shared device's session ends after `SESSION_IDLE_MINUTES` (15) unused; since a request marks a session used at most once a minute, it can end up to a minute early. An open socket isn't use. `DEMO_MODE` (default off) is refused at startup when `SHEARPATH_ENV` is `prod` or the database is `shearpath_prod`. Out of demo mode, a demo session (no account) is no session, so a leftover demo cookie gets 401 too. A signed-in session on a retired or unknown workspace gets 401 from `GET /session`, in either mode, and is never moved into the demo.*

*Note 2026-12-04, password change and workspaces as built ([#182](https://github.com/Avi-E-Koenig/shearpath/issues/182)): an account with a temporary password (`must_change_password`) may do nothing but `POST /session/password` after signing in: every workspace endpoint answers `403 password-change-required`, the socket is refused with the same code, and a socket whose account gets the flag later is dropped at its next subscribe or check. Changing the password needs the current one, follows the password rule, refuses the same password, clears the flag, and ends **every** session of the account, its sockets included, the browser getting a fresh session in the same workspace. An account in several workspaces signs in to a session with no workspace (`auth.session.workspace_id` is null only with a user), which answers `403 workspace-choice-required` until `POST /session/workspace` picks one of the workspaces `GET /session` lists; the same call switches workspace later, without the password, while the session is valid. Either way the session ends and a new one opens in the workspace ("changing workspace starts a new session"). The interim `409 workspace-choice-required` at sign-in is gone.*

*Note 2026-12-05, actors as built ([#183](https://github.com/Avi-E-Koenig/shearpath/issues/183)): the records that name who acted are a task's claimant (`coordination.task.claimed_by_*`, event `TaskClaimed`) and the surplus decision (`production.surplus_disposition.decided_by_*`, event `SurplusDecided`). Each keeps its role and name and gains a nullable user id: signed in, the account's id and display name; in demo mode no user id and the role's fictional person, as before. The surplus decision also gains the name, backfilled with the demo planner's. `TaskClaimed` v2 and `SurplusDecided` v2 (which now names the planner at all) carry an optional `userId`; v1 events stay readable. No foreign key to `auth.account`: history keeps who acted whatever becomes of the account. A task claimed by an account was at first resolved only by that account; [#199](https://github.com/Avi-E-Koenig/shearpath/issues/199) reverted that, so a claim can't get stuck with someone absent: any holder of the role resolves it, and the user id stays a record beside the claim.*

*Note 2026-12-06, administration as built ([#184](https://github.com/Avi-E-Koenig/shearpath/issues/184)): `/api/v1/admin/members` (administrator only, the session's workspace only) lists members, creates an account with a server-chosen temporary password, adds an existing account by username, sets roles, removes a member and resets a password. A temporary password is in the create or reset response only (`Cache-Control: no-store`), kept only as its hash; these endpoints take no idempotency key, since a stored response would keep it. A role change or removal revokes the member's sessions in that workspace; a reset, or a host disable, revokes all of them. A reset is refused (`403 account-in-other-workspaces`) unless the administrator also administers every other workspace the account belongs to, since a password is the account's: otherwise one workspace's administrator could take over an account working in another. A change that leaves a workspace with no enabled administrator is refused (`409 last-administrator`). Each change is an outbox event in the workspace (`MemberAdded`, `MemberRolesChanged`, `MemberRemoved`, `MemberPasswordReset`) with the administrator as actor, written in the same transaction by `shearpath_auth`, which may now insert (only) outbox events in its scoped workspace. Host commands `pnpm auth:account <env> disable|delete` record `AccountDisabled` / `AccountDeleted` in each of the account's workspaces; deleting the last administrator is refused, disabling never is.*

## Demo mode

- **`DEMO_MODE` defaults to off.** Staging and local runs turn it on.
- **Prod refuses to start with it on,** rather than ignoring it.
- **With it on,** `GET /session` gives a visitor a session in the current demo workspace. With it off, a request without a valid session gets `401`.

## Considered options

- **A self-hosted OpenID Connect server** (Keycloak, for example). Single sign-on and multi-factor sign-in ready-made, but a heavy service to run, upgrade and back up for a few accounts.
- **An external identity provider.** The least security code of our own, but a vendor, a cost, and a shop floor that can't sign in when its internet is down.
- **Signed tokens (JWT) instead of session rows.** No lookup per request, but revoking one at once needs the lookup anyway.
- **Passkeys only.** Resistant to phishing, but awkward on shared stations without security keys, and needs a recovery path from day one.
- **Password plus a station PIN now.** Better for operators, but it needs station enrolment and lockout rules before stations are modeled (#114).
- **Sign-in on staging too.** One mode only, but it brings back the friction ADR 0007 rejected.

## Consequences

- We own password storage, resets, throttling and their security updates.
- An OpenID Connect login can be added later in front of the same session, if a customer needs single sign-on.
- Each request costs one more indexed read.
- Sessions, accounts and memberships need migrations, a sixth database role in the bootstrap, and its password added everywhere [ADR 0021](0021-secrets-from-the-environment.md) lists.
- Tests cover: a forged or expired cookie, a role the session doesn't hold (REST and `subscribe`), a revoked session's open socket, another workspace's session, sign-in throttling, and prod refusing to start in demo mode.
- TLS must be in place before prod, because the cookie is `Secure`.

*Note 2026-12-04, session commands and idempotency ([#199](https://github.com/Avi-E-Koenig/shearpath/issues/199)): `POST /session/sign-in`, `/session/sign-out`, `/session/password` and `/session/workspace` take no `Idempotency-Key`, the same exception as `/admin/members`. Retrying any of them is harmless: a second sign-in or switch opens another session and ends the one it replaces, a second sign-out finds nothing to end, and a second password change fails on the old password. Replaying a stored response would hand out a session token, or a cookie for one, to whoever presents the key.*

*Note 2026-12-05, host commands drop sockets at once ([#197](https://github.com/Avi-E-Koenig/shearpath/issues/197)): `auth:account disable` and `delete` run outside the api, so they reach the per-session rooms as `events` reaches the topic rooms: inside the transaction that revokes the sessions, they `pg_notify` the Socket.IO Postgres adapter's own disconnect message (`adapterDisconnect` in `platform`, tested against the adapter) for each revoked session. Every listening api replica disconnects those sockets when the transaction commits; the live-session check stays the backstop for a replica that wasn't listening.*
