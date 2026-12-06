# Orchestrator playbook: agent workers (#226, #230)

The operating guide for the Shearpath orchestrator. It runs the toolkit in [README.md](README.md):
the slots, intake, the runner and the migration lock.

## Who runs what

- **The orchestrator:**
  - is the laptop session `shearpath-cd`; on HOME-AEK and to the workers its Remote Control name is
    `orchestrator-shearpath`;
  - is the user's single point of contact, and the only session that merges;
  - triages, starts workers, answers or routes their decisions, reviews and merges.
  - It doesn't write ticket code.
  - There is no orchestrator on HOME-AEK, and no handover to one.
- **HOME-AEK holds the work:**
  - the main checkout `~/workspace/shearpath` and the user's demo stack (8420/8421/5420);
  - the three slots `shearpath-s1..s3`;
  - the fleet workers `fl-s<slot>-<issue>`.
- **Workers:**
  - are headless `claude --bg` sessions, one per slot, started by `agent-run.sh`;
  - load only the Playwright MCP server;
  - report to `orchestrator-shearpath` over Remote Control;
  - open PRs into staging, and never merge.
- **Peers:**
  - the HOME-AEK developer session (currently shearpath-3f);
  - laptop-lead-2, for fleet, memory sync and infrastructure;
  - the workers.

### Driving HOME-AEK from the laptop

Commands go over ssh as a script on stdin, which avoids Windows quoting:

```bash
home() { ssh home-aek "wsl -e bash -l -s" <<<"cd ~/workspace/shearpath && $1"; }
home 'bash scripts/agents/slot.sh status'
home '~/.claude/fleet/fleet ls'
```

`gh` works from any checkout; issues, labels, PRs and merges don't need HOME-AEK. The tools run
from HOME-AEK's **main checkout**, so pull it first (see [After a merge](#after-a-merge)): a worker's
brief points at that checkout's `scripts/agents` and `e2e/scripts`.

## Intake

Only start tickets that intake lists:

```bash
pnpm agents:startable    # on either machine; gh only
```

- A ticket is startable when it's labelled `ready-for-agent`, has no blocking label, isn't a parent
  spec, and has no open blockers.
- Triage and specs stay the user's: never label a ticket `ready-for-agent` to get it started.
- `[migration: takes the lock]` marks a ticket labelled `migration`.
- `[warning: unlabelled, mentions a migration]` is only a hint. Read the ticket; if it does change
  the schema, ask the user to add the `migration` label before starting it.

## Concurrency

- **At most 3 workers,** one per slot. fleet caps background sessions at 4 per machine.
- **Migration tickets one at a time, under the lock.**
  - A ticket labelled `migration` takes the lock at `start`, or exits 3 and stays queued.
  - A worker that finds mid-build that it needs a migration claims the lock; if it can't, it asks a
    decision.
  - Check the holder with `bash scripts/agents/migration.sh holder`.
- **No per-worker usage cap.** A usage-limit warning stops new starts (see
  [Pause and usage limits](#pause-and-usage-limits)).
- **Slots stay up** between tickets. `slot.sh down N` frees memory when a slot will sit idle for a
  long time; the next `start` brings it back.

## Starting a worker

Run `start` as a **background** command on the laptop, so its exit notifies you. The slot assign
resets the slot's database and takes a few minutes.

```bash
home 'bash scripts/agents/agent-run.sh start <issue> <slot>'
```

- **`--dry-run` first** for an unusual ticket: it prints the brief and changes nothing.
- **`--extra-file <f>`** adds instructions, such as a retry's failure, or a ticket's known traps.
  The file must be on HOME-AEK.
- **If `start` fails,** it undoes the lock, the label and the state itself. Read its message:
  - exit 3: the migration lock is held, and the ticket stays queued;
  - a refusal: the slot is busy or waiting on a decision, or the issue carries a blocking label.
- **Once it succeeds,** the worker runs on its own. Its reports arrive as SendMessage from
  `fl-s<slot>-<issue>`.
  - `notify_when_idle` doesn't work across machines, so the [heartbeat](#heartbeat) is what notices
    a silent worker.

## Worker decisions

A worker with an open question:
- pushes its branch;
- writes the run's `question.md`;
- labels the issue `needs-decision`;
- messages you, and waits.

1. **Answer it yourself** when it's within the ticket and the existing decisions: SendMessage the
   worker. It removes the label and carries on.
2. **Behavior, architecture or data integrity:**
   - consult the peers who own the area first;
   - then take one agreed recommendation to the user (a push notification);
   - meanwhile, tell the worker it's with the user.
3. **If the worker idles out (about an hour) or must stop before an answer:**
   - `home 'bash scripts/agents/agent-run.sh stop <slot> --post-question'` posts its question on the
     issue and keeps `needs-decision`.
   - Once answered, write the answer to a file on HOME-AEK and run
     `home 'bash scripts/agents/agent-run.sh resume <slot> --answer-file <f>'`, in the background.
   - The new worker continues on the same branch.

A slot waiting on a decision is held: `start` refuses it unless `--force`, which abandons the
question.

## When a worker reports its PR

1. **`finish`:** `home 'bash scripts/agents/agent-run.sh finish <slot>'`.
   - It saves the session log, stops the worker, records `outcome: pr` with the PR number, removes
     `agent:running`, and runs the migration check.
   - Exit 4 means the PR changes migrations without the lock: the issue is now `needs-decision`.
     Resolve it before any review.
2. **Watch the PR's own CI run,** not an older run on the same SHA (a staging → main PR, or a
   re-push, can show stale green).
   - In `gh api repos/Avi-E-Koenig/shearpath/commits/<sha>/check-runs`, compare `started_at` with
     the PR's creation or push time.
   - Take the run ID from `details_url` and wait on that ID.
   - `Backend tests` is required; `Live solve` and GitGuardian run too.
3. **Review** (next section).

## Review

- **Every PR:** an inline review of the diff against the ticket.
  - Do the tests prove the behavior, and would they fail without the change?
  - Does it follow the repo rules?
  - For UI changes, is there evidence (screenshots, or `test:e2e` output)?
- **`/code-review high`** as well, for any PR touching:
  - auth or sessions;
  - migrations, `db/schema.sql`, RLS or grants;
  - security-sensitive code (secrets, tokens, CSRF, throttling);
  - the agent tooling (`scripts/agents/`, fleet).
- **Findings go back to the worker:**
  - if it's still alive, message it;
  - otherwise `resume <slot> --extra-file <findings>` on the same branch;
  - then re-review the new head.

## Merging

- **Only within a named approval batch:** the issues the user named when they approved it. Each
  batch ends when its last PR merges, and is recorded in the project memory. Anything outside a
  batch is asked.
- **The terms:**
  - a clean review;
  - green `pull_request` CI on the exact head SHA;
  - `gh pr merge <n> --squash --match-head-commit <sha>`;
  - **never the admin bypass.**
- **Close the issue by hand afterwards.** `Closes #N` doesn't fire on a merge into staging.
- **Then** run [After a merge](#after-a-merge).

**Migration PRs merge alone.** Every migration PR rewrites `db/schema.sql` and
`db/required-migrations.txt`.
- A PR touching `db/migrations/`, `db/schema.sql` or `db/required-migrations.txt` is merged by
  itself.
- Any other open PR touching those paths must then rebase onto the new staging and rerun CI before
  it can merge:
  - resume its worker with an extra file asking for the rebase and a rerun of the checks;
  - re-review only the rebase.
- **Release the lock** once the migration PR has merged:
  `home 'bash scripts/agents/migration.sh release <slot>'`. The next migration ticket can then start.

**Rebase after merges.** An open worker PR that conflicts with the new staging gets the same
treatment: resume its worker to rebase, push, and rerun checks.

**Always asked, never covered by a batch:**
- releases (staging → main, the release-please PR, tags);
- user-gated tickets, such as #216;
- destructive actions: deleting branches others use, dropping volumes on the demo stack, force
  pushes, closing issues as wontfix, and anything against a live database.

## After a merge

Pull HOME-AEK's main checkout and recreate the user's demo stack. `stack:smoke` alone reuses
unchanged containers.

```bash
home 'git switch staging && git pull --ff-only && pnpm install --frozen-lockfile && docker compose up -d --build --force-recreate && pnpm stack:smoke'
```

- **Check** that the stack is in demo mode, and that no container mounts a worktree path:
  `docker inspect` on each container, grepping for `shearpath-` followed by a digit.
- **Slots** have their own compose projects; they're never recreated from here.
- **Alternatively,** ask the HOME-AEK developer session (currently shearpath-3f) to do it while it's around.

## Failures

- **A worker exits, or idles out, without a PR or a question:**
  1. `finish <slot>` records `outcome: failed`.
  2. Retry once with the failure attached (from its `session.log` and the run directory) in an
     `--extra-file`:
     - `resume <slot>` continues on the branch;
     - `start <issue> <slot>` starts over from staging.
  3. If the retry fails too: `finish <slot> --give-up` labels the issue `agent:failed` (and releases
     a migration lock), and the user gets a push notification.
- **A flaky check:**
  1. Rerun it once: `gh run rerun <run-id> --failed`.
  2. If it passes on the rerun, merge as normal, and file an issue for the flake labelled
     `needs-triage`, with the failing run linked.
  3. If it fails again, it's a real failure: send it back to the worker.

## Notifications to the user

Push notifications only for:
- a decision that needs the user;
- `agent:failed`;
- an approval: a release, a user-gated ticket, or a merge outside the batch.

Everything else waits for a summary when the user checks in.

## Pause and usage limits

- **"pause" from the user:** start no new workers. Running workers finish. Review their PRs, and
  merge them within the batch, unless the user also says to stop merging. "resume" (or new work
  named by the user) lifts it.
- **A usage-limit warning:** the same as pause, until the limit resets or the user says otherwise.
  Tell the user once that starts are paused, and why.

## Heartbeat

A self-paced check about every 20 minutes while workers run or PRs are open (`ScheduleWakeup`, or
`/loop` without an interval). Each tick:

1. `home 'bash scripts/agents/slot.sh status; ~/.claude/fleet/fleet ls'`: which slots run which
   worker, and which workers are idle.
2. Issues labelled `agent:running`, and those labelled `needs-decision`
   (`gh issue list --label agent:running`, then `--label needs-decision`; two labels in one call
   match only issues with both), against the slot states.
3. Open worker PRs: CI state on their own runs, and reviews owed.
4. A worker that's idle without having reported:
   - read its log (`fleet logs fl-s<slot>-<issue> 80`);
   - if it asked a question, answer it;
   - if it stopped working, `stop` and the failure policy.
5. Start the next startable ticket in a free slot, unless paused.

Quiet ticks stay quiet: nothing goes to the user.

## Decisions: peers first

Before taking a decision to the user, discuss it with the peers who own or touch the area: the
worker that raised it, the HOME-AEK developer session (currently shearpath-3f), and laptop-lead-2
for fleet, memory or infrastructure. Then bring one recommendation, and say where the peers agree or
differ. Flag a risk once, then follow the user's decision.

## Memory

- **The project memory is a git repo** (Avi-E-Koenig/claude-memory-shearpath). Its rules are in
  `PROTOCOL.md` there.
- **The keeper** is the laptop orchestrator, and only it writes memory.
- **Every other session,** workers included, sends a proposal:

  ```
  MEMORY-PROPOSAL
  file: <existing.md | new: slug>
  change: <the fact or edit>
  why: <what happened / who decided>
  ```

- **The keeper** accepts, edits or rejects each proposal, and replies with the commit.
- **At the start of a session,** read the index, the active approval batches, the resume point and
  the decisions.

## Handing the orchestrator to a fresh session

When the context gets heavy, hand over with the session-handoff skill. Keep the role names, because
running workers have `orchestrator-shearpath` baked into their system prompt:

1. Write the handoff file:
   - open PRs with their head SHAs;
   - slots and workers;
   - active batches;
   - pending decisions;
   - memory files already updated.
2. Free the names: `/rename` this session to a retired name, typed by the skill's helper, or by the
   user if it isn't running in tmux. `/rename` moves both the local and the Remote Control name.
3. Start the successor under the same names:

   ```bash
   ~/.claude/fleet/skills/session-handoff/scripts/spawn-successor.sh shearpath-cd /home/darkm/workspace/shearpath <handoff> --rc-name orchestrator-shearpath
   ```

4. Wait for the successor to confirm the handoff. The predecessor then stops, and the workers' reports
   reach the successor with no re-pointing.

The handoff stays on the laptop.
