# Agents toolkit (HOME-AEK)

Tooling for running several Claude Code workers on HOME-AEK at once (#226). Each worker gets an
isolated **slot**; the orchestrator assigns tickets to slots, starts workers and reviews their PRs.
Everything runs inside WSL on HOME-AEK, from sibling worktrees of the main checkout.

This README grows with the toolkit: slots (#227), then intake and state (#228) are below; the worker
runner and screenshots follow in #229, and the playbook in #230.

## Slots

A slot is a worktree plus a whole stack of its own, so a worker's builds, database and e2e runs can't
touch another slot or the user's demo stack.

| | Main stack (the user's demo) | Slot 1 | Slot 2 | Slot 3 |
|---|---|---|---|---|
| Checkout | `shearpath/` | `shearpath-s1/` | `shearpath-s2/` | `shearpath-s3/` |
| Compose project | `shearpath` | `shearpath-s1` | `shearpath-s2` | `shearpath-s3` |
| Web (Vue) | 8420 | 8430 | 8440 | 8450 |
| web-next | 8421 | 8431 | 8441 | 8451 |
| Postgres | 5420 | 5430 | 5440 | 5450 |

The rule is in [`slots.ts`](slots.ts): proxy `8420 + 10·N`, web-next one above it, Postgres
`5420 + 10·N`, slots 1–3 only. It's unit-tested in `checks/agent-slots.test.ts`. The Compose project
namespaces the slot's containers, network, images and Postgres volume (`shearpath-sN_postgres-data`).
**The main stack is never a slot**, and no slot command acts on it.

Each slot's `.env` is a real file: the main checkout's `.env` (the same local passwords), plus the
slot's `COMPOSE_PROJECT_NAME` and ports. `slot.sh` rewrites it on every `up`, so changes to the main
`.env` reach the slots. It's never a link, so the main `.env` is never written through it.

### Commands

Run them from any checkout of the repository (`pnpm agents:slot …` or `bash scripts/agents/slot.sh …`):

| Command | What it does |
|---|---|
| `up <slot>` | Makes the worktree on first use (detached at `origin/staging`), writes its `.env`, installs, then runs `scripts/stack-smoke.sh` there: database setup and migrations, the stack built and healthy, the demo seeded, the proxy checks. |
| `down <slot> [--volumes]` | Stops and removes the slot's containers and network; `--volumes` also drops its database. |
| `reset <slot>` | A fresh database: drops the slot's volume, then `up`. |
| `assign <slot> <issue> <branch>` | Puts the worktree on `<branch>`, newly created from `origin/staging`, then `reset`. Refuses if the worktree has uncommitted changes or commits not on the remote, or if `<branch>` exists locally with unpushed commits. Records the slot's issue and branch in `~/.local/state/shearpath-agents/slot-N.json`. |
| `status` | Each slot's issue, branch, ports and stack health. |
| `run <slot> -- <command…>` | Runs a command in the slot's worktree with the slot's variables exported. |
| `env <slot>` | Prints the slot's variables as `export` lines. |

**Run smoke and e2e through `run`.** `scripts/stack-smoke.sh` and `e2e/playwright.config.ts` read
`PROXY_PORT` and `PROXY_NEXT_PORT` from the environment, not from `.env`, and default to the main
stack's 8420/8421. Inside a slot's worktree, always:

```bash
pnpm agents:slot run 1 -- pnpm test:e2e
pnpm agents:slot run 1 -- pnpm test:e2e:prod
```

The guard: before any Compose command, `slot.sh` checks that the slot's worktree resolves to its
own project (`shearpath-sN`) and refuses otherwise.

### Capacity

Measured on 2026-12-06: two slots running the full e2e suite (demo and @prod) at once, with the main
stack up, peaked at 7.7 GB used of WSL's 15.8 GB (8.1 GB still available). A slot's stack idles at
about 0.6 GB. Image builds and Playwright are the peaks.

The sign-in address throttle (30 failures per 15 minutes) is per api and database, so each slot
counts its own. A slot running `pnpm test:e2e:prod` twice within 15 minutes trips its own throttle
(#225), not another slot's.

### Recovery

- **A slot is in a bad state:** `slot.sh reset <slot>` (fresh database), or
  `slot.sh down <slot> --volumes` then `up`.
- **Its worktree is broken:** `slot.sh down <slot> --volumes`, then
  `git worktree remove --force ../shearpath-sN` from the main checkout (only after pushing anything
  worth keeping), then `slot.sh up <slot>` makes it again.
- **A port is taken:** `ss -ltnp | grep :84N0` shows who holds it. Slots use only their own ports.
- **The state file is stale:** delete `~/.local/state/shearpath-agents/slot-N.json`; `status` then
  shows `-` for the issue.
- **Images pile up:** each slot builds its own (`shearpath-sN-*`). Run `docker image prune` while the
  slots are down.

## Intake: what can start now

```bash
pnpm agents:startable          # startable tickets, oldest first, then every skipped one with why
pnpm agents:startable --json   # the same, as {startable: [...], skipped: [...]}
```

A ticket is **startable** when all of these hold:
- it's an open issue (not a pull request), labelled `ready-for-agent`;
- it has none of the labels `needs-decision`, `agent:running`, `agent:failed`, `needs-triage` or
  `ready-for-human`;
- it isn't a parent spec: an issue with native sub-issues is worked through its tickets, never as a
  ticket itself;
- every issue it's natively **blocked by** is closed.

Each startable ticket shows its parent spec, when it has one, and a **migration hint**: whether its
title or body mentions a migration, schema, DDL or `db/migrations`. Tickets with that hint run one at
a time. The hint is coarse. It flags tickets that merely talk about migrations (#228's own spec does),
and it misses a schema change nobody wrote down, so read the ticket before relying on it either way.

The filter is the pure function in [`intake.ts`](intake.ts), unit-tested in
`checks/agent-intake.test.ts` against a fixture recorded from this repo
(`pnpm agents:startable --record checks/fixtures/agent-intake-live.json`) and synthetic cases. The
command reads the issues and each one's `GET /repos/{owner}/{repo}/issues/{n}/dependencies/blocked_by`
through `gh api`. `SHEARPATH_REPO` points it at another repository.

### Labels

| Label | Means | Set by |
|---|---|---|
| `agent:running` | A worker is on the ticket. | The runner, when the worker starts; removed when it ends. |
| `needs-decision` | Blocked on the user: the question is in the issue's comments. | The worker or the runner, on a decision exit. |
| `agent:failed` | A worker failed twice; a human should look. | The runner, after the second failure. |

## State file

`~/.local/state/shearpath-agents/slot-N.json` (or under `$SHEARPATH_AGENTS_STATE`), outside the
repo: one record per slot, so the orchestrator can tell who works where after a restart.

```json
{"slot":1,"issue":225,"branch":"fix/225-throttle","assignedAt":"…",
 "worker":"fl-s1-225","sessionId":"…","log":"…","startedAt":"…","outcome":"running"}
```

- `slot.sh assign` writes `slot`, `issue`, `branch` and `assignedAt`.
- The runner (#229, which wraps `fleet spawn` of a `claude --bg` session) adds `worker`
  (`fl-sN-<issue>`), `sessionId`, `log` and `startedAt`. When the run ends it sets `endedAt`,
  `outcome` (`running`, `pr`, `needs-decision` or `failed`) and `pr`.
- `pid` is optional: a `--bg` session is tracked by its session id.

Helpers in [`state.ts`](state.ts), unit-tested in `checks/agent-state.test.ts`:

```bash
node scripts/agents/state.ts get <slot>                      # the record, or nothing
node scripts/agents/state.ts assign <slot> <issue> <branch>  # a new record
node scripts/agents/state.ts set <slot> key=value…           # merge fields
node scripts/agents/state.ts clear <slot>
```

Writes are atomic (a temporary file, then a rename) and private (mode 600). A missing file reads as
no state. A corrupt one (not JSON, the wrong shape, or another slot's record) is moved aside to
`slot-N.json.corrupt-<time>`, reported on stderr, and reads as no state: it's never silently lost.
