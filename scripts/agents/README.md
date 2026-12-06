# Agents toolkit (HOME-AEK)

Tooling for running several Claude Code workers on HOME-AEK at once (#226). Each worker gets an
isolated **slot**; the orchestrator assigns tickets to slots, starts workers and reviews their PRs.
Everything runs inside WSL on HOME-AEK, from sibling worktrees of the main checkout.

Below: slots (#227), intake and state (#228), and the worker runner, migration lock and screenshots
(#229). **How the orchestrator runs it all** (intake, concurrency, decisions, review, merging,
failures, the heartbeat, handoff): [PLAYBOOK.md](PLAYBOOK.md) (#230).

## Slots

A slot is a worktree plus a whole stack of its own, so a worker's builds, database and e2e runs can't
touch another slot or the user's demo stack.

| | Main stack (the user's demo) | Slot 1 | Slot 2 | Slot 3 |
|---|---|---|---|---|
| Checkout | `shearpath/` | `shearpath-s1/` | `shearpath-s2/` | `shearpath-s3/` |
| Compose project | `shearpath` | `shearpath-s1` | `shearpath-s2` | `shearpath-s3` |
| Web (proxy) | 8420 | 8430 | 8440 | 8450 |
| web-next (pre-cutover branches only) | 8421 | 8431 | 8441 | 8451 |
| Postgres | 5420 | 5430 | 5440 | 5450 |

The rule is in [`slots.ts`](slots.ts): proxy `8420 + 10·N`, web-next one above it, Postgres
`5420 + 10·N`, slots 1–3 only. Since the cutover (#216) the proxy serves web-next on its one port
and Compose ignores `PROXY_NEXT_PORT`; the rule keeps it until every branch from before the cutover
is rebased, so such a branch in a slot never lands on the user's 8421 or another slot's ports. It's unit-tested in `checks/agent-slots.test.ts`. The Compose project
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
`PROXY_PORT` from the environment, not from `.env`, and default to the main stack's 8420. Inside a slot's worktree, always:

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
counts its own. `pnpm test:e2e:prod` raises the address limit for its test api (#225), so repeated
runs in one slot don't refuse each other.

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

## Worker runner

`agent-run.sh` works one ticket in one slot with a headless worker: a `claude --bg` session started
through fleet (`~/.claude/fleet/fleet spawn`), with Remote Control, reporting to the orchestrator.
The orchestrator stays on the laptop as `orchestrator-shearpath`; it watches each worker with
`notify_when_idle` instead of polling, and the user can attach to any worker.

```bash
bash scripts/agents/agent-run.sh start 154 1                    # ticket #154 in slot 1
bash scripts/agents/agent-run.sh stop 1 --post-question         # idle-out fallback: post its question
bash scripts/agents/agent-run.sh resume 1 --answer-file a.md    # a new worker, same branch, with the answer
bash scripts/agents/agent-run.sh finish 1 [--give-up]           # record the PR (or the failure), stop the worker
```

**`start <issue> <slot>`:**
1. Checks everything before it changes anything: the files given, fleet's `--mcp-config` support,
   and the slot and issue. It refuses if the slot is running a worker, the issue isn't open, or the
   issue is labelled `agent:running`, `needs-decision` or `agent:failed`. A slot whose ticket is
   waiting on a decision is refused too, unless `--force` gives it to the new ticket.
2. A ticket labelled `migration` takes the migration lock first, or stays queued (exit 3) while
   another slot holds it.
3. `slot.sh assign`: a new branch from origin/staging and a fresh, seeded database. The branch is
   `<type>/<issue>-<slug>`, with the type taken from a Conventional Commits title (`feat` by
   default); `--branch` overrides it.
4. Labels the issue `agent:running`.
5. Fills the brief into the run's directory.
6. `fleet spawn fl-s<slot>-<issue> <slot dir> --rc --report-to <target> --board <batch> --model <model> --mcp-config mcp.json -f brief.md`.
7. Records worker, session id, run and start time in the slot's state (`outcome: running`).

`--dry-run` only prints the brief. `--extra-file` adds instructions to the brief.

**A failed start or resume undoes itself:** it releases a lock it took (one held before is kept),
removes `agent:running` or restores `needs-decision`, and marks the slot's state `failed`. Once fleet
has started the worker, nothing is undone; a spawn output without a session id only warns.

**Settings** (environment):

| Variable | Default |
|---|---|
| `SHEARPATH_AGENTS_REPORT_TO` | `orchestrator-shearpath` |
| `SHEARPATH_AGENTS_BOARD` | `shearpath-agents` |
| `SHEARPATH_AGENTS_MODEL` | `opus` (also `--model`) |
| `FLEET` | `~/.claude/fleet/fleet` |

**Runs and logs:** each start or resume gets a directory,
`~/.local/state/shearpath-agents/runs/s<slot>-<issue>-<time>/`, holding:
- the brief (`brief.md`), its values (`values.json`) and the worker's MCP config (`mcp.json`);
- the assign or up log, and fleet's spawn output;
- the worker's open question (`question.md`);
- the session log (`session.log`), saved from `fleet logs` when the worker is stopped or finished.

### The brief

[`brief.md`](brief.md), filled by the pure [`brief.ts`](brief.ts) (unit-tested in
`checks/agent-brief.test.ts`; a value the template uses but the run lacks is refused).

The brief tells the worker:
- **Its slot:** its worktree, branch and ports. Every stack, smoke and e2e command goes through
  `slot.sh run <slot> --`, because a bare one hits the user's demo stack. It never touches another
  slot, the main checkout or the main stack.
- **The repo rules:** Conventional Commits, tests that would fail without the change, `pnpm check`,
  a PR into staging with "Part of #P, closes #N" and an Evidence section; never merge, never push to
  staging or main.
- **Tools:** of the MCP tools, Playwright only, against its slot.
- **The migration lock** and the check before the PR (below).
- **UI evidence** through the screenshots command.
- **The decision protocol** and reporting to the orchestrator.

The brief names the runner's own checkout for the tools, so a worker on a branch from an older
staging still has them.

### Decisions and resume

On an open question of behavior, architecture or data integrity, the worker:
1. pushes its branch;
2. writes the question, options and recommendation to the run's `question.md`;
3. labels the issue `needs-decision`;
4. sends the question to the orchestrator with SendMessage, and waits. The answer comes back as a
   message; the worker removes the label and carries on.

If the worker stops or idles out (about an hour) before an answer:
1. `agent-run.sh stop <slot> --post-question` saves its log, stops it, and comments `question.md`
   on the issue.
2. Once answered, `agent-run.sh resume <slot> --answer-file <file>` brings the slot up again on the
   same branch (fast-forwarded to the pushed one), swaps `needs-decision` for `agent:running`, and
   spawns a new worker. A ticket labelled `migration` takes the lock again first, or stays queued
   (exit 3). Its brief carries the answer and says to continue from the branch's commits.

### Finishing

When the worker reports its PR, `agent-run.sh finish <slot>`:
- saves the log and stops the worker;
- records `outcome: pr` and the PR number, after the migration check;
- removes `agent:running`.

Without a PR, or with `--give-up`, it records `outcome: failed` and releases the migration lock if
the slot holds it.

`agent-run.sh stop <slot>` records `outcome: stopped`, which frees the slot for the next `start`;
a slot with an open question keeps `outcome: needs-decision`, and its lock, for resume. The failure policy (one retry with the failure attached,
then `--give-up`, which labels `agent:failed`) is the orchestrator's, in #230's playbook.

## Migration lock

At most one slot at a time writes migrations. Every migration PR rewrites `db/schema.sql` and
`db/required-migrations.txt`, so two of them always collide.

```bash
bash scripts/agents/migration.sh claim <slot> <issue>   # take it (again is fine); exit 3 if another slot holds it
bash scripts/agents/migration.sh release <slot>         # give it back (--force for a stale one)
bash scripts/agents/migration.sh holder                 # "slot=N issue=M since=…", or nothing
bash scripts/agents/migration.sh check <slot>           # exit 4: the branch changes migrations without the lock
```

The lock is an owner file in the state dir, read and changed only under `flock`, so it outlives any
one process and records who holds it.
- **A ticket labelled `migration`** takes it at `start`.
- **A worker that finds mid-build it needs a migration** claims it before writing under
  `db/migrations/`. If another slot holds it, the worker takes the decision path.
- **Before the PR**, the worker runs `check`, and `finish` runs it again. A diff touching
  `db/migrations/`, `db/schema.sql` or `db/required-migrations.txt` without the lock means
  `needs-decision`.

**Release the lock when the PR merges.** The merge-alone rule in #230's playbook is the backstop.
The keyword hint from intake is only a warning on tickets without the `migration` label.

## Screenshots

```bash
bash scripts/agents/slot.sh run <slot> -- node <checkout>/e2e/scripts/screenshots.ts --out <dir> /planner /operator@820 /warehouse@390
```

- One full-page PNG per route, at the given width (1280 by default), of the web app in
  demo mode.
- Console errors are listed at the end.
- It refuses to run outside `slot.sh run`, so it never shoots the user's demo stack.

## MCP servers in `--bg` workers

**Finding (2026-12-06, a fleet session in a worktree on HOME-AEK).** Without restriction, a `--bg`
session loads every MCP server: the project's Playwright (25 tools, which navigated to slot 1's
web-next), and every user-scope and claude.ai connector, including Gmail, Drive, Calendar,
DigitalOcean (~190 tools), Atlassian, artifacts, Docs and Figma.

**Workers load Playwright only (user decision).**
- The runner writes the `playwright` entry of the repo's `.mcp.json` to the run's `mcp.json`, and
  passes it to `fleet spawn --mcp-config`, which adds `--strict-mcp-config`, so nothing else loads.
- It refuses to spawn with a fleet that lacks `--mcp-config`.
- **Checked (2026-12-06, fleet 8530ef9):** a `--bg` worker in slot 1 spawned with this config had
  Playwright's 25 tools and no other `mcp__` tool, and navigated to slot 1's web-next.
- The brief also says: Playwright only, against the worker's own slot.
