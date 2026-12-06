#!/usr/bin/env bash
# The worker runner (#229): one ticket in one slot, worked by a `claude --bg` session through fleet
# (~/.claude/fleet/fleet), reporting to the orchestrator. README.md beside this file.
#
#   agent-run.sh start <issue> <slot> [--branch b] [--model m] [--extra-file f] [--dry-run]
#                assign the slot, label agent:running, record the state, fill the brief, spawn the worker
#   agent-run.sh resume <slot> [--answer-file f] [--extra-file f]
#                a new worker on the same branch, with the answer to the open question in its brief
#   agent-run.sh stop <slot> [--post-question]
#                save the session log and stop the worker; --post-question comments its open question
#                on the issue (the idle-out fallback)
#   agent-run.sh finish <slot> [--give-up]
#                after the worker is done: the PR (or not) into the state and labels, the log saved,
#                the worker stopped; --give-up also labels agent:failed
#
# Settings (environment): SHEARPATH_AGENTS_REPORT_TO (default orchestrator-shearpath),
# SHEARPATH_AGENTS_BOARD (default shearpath-agents), SHEARPATH_AGENTS_MODEL (default opus),
# SHEARPATH_AGENTS_STATE (default ~/.local/state/shearpath-agents), FLEET (default ~/.claude/fleet/fleet).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)
main=$(git -C "$here" worktree list --porcelain | sed -n '1s/^worktree //p')
workspace=$(dirname "$main")
state_dir=${SHEARPATH_AGENTS_STATE:-$HOME/.local/state/shearpath-agents}
report_to=${SHEARPATH_AGENTS_REPORT_TO:-orchestrator-shearpath}
board=${SHEARPATH_AGENTS_BOARD:-shearpath-agents}
model=${SHEARPATH_AGENTS_MODEL:-opus}
fleet=${FLEET:-$HOME/.claude/fleet/fleet}
repo=${SHEARPATH_REPO:-Avi-E-Koenig/shearpath}
export SHEARPATH_AGENTS_STATE=$state_dir

die() { echo "agent-run: $1" >&2; exit "${2:-1}"; }
usage() { sed -n '5,15p' "$0" | sed 's/^# \{0,1\}/  /' >&2; exit 2; }
state() { node "$here/state.ts" "$@"; }
field() { node -e 'const v = JSON.parse(process.argv[1] || "{}")[process.argv[2]]; if (v !== undefined) console.log(v)' "${1:-}" "$2"; }
slot_dir() { node "$here/slots.ts" env "$1" >/dev/null || exit 2; echo "$workspace/shearpath-s$1"; }
has_worker() { "$fleet" ls 2>/dev/null | awk '{print $1}' | grep -qx "$1"; }
label() { gh issue edit "$1" --repo "$repo" "${@:2}" >/dev/null; }
now() { date -u +%FT%TZ; }

# The branch for a ticket: its Conventional Commits type (feat by default), its number and a slug.
branch_for() {
  local issue=$1 title=$2 type=feat rest
  if [[ $title =~ ^(feat|fix|docs|refactor|perf|test|build|ci|chore)(\([^\)]*\))?!?:\ *(.*)$ ]]; then
    type=${BASH_REMATCH[1]}
    rest=${BASH_REMATCH[3]}
  else
    rest=$title
  fi
  local slug
  slug=$(tr '[:upper:]' '[:lower:]' <<<"$rest" | sed -E 's/[^a-z0-9]+/-/g; s/^-+//' | cut -d- -f1-5 | sed -E 's/-+$//')
  echo "$type/$issue-$slug"
}

# Fills brief.md for this run into $run/brief.md.
write_brief() {
  local issue=$1 slot=$2 branch=$3 title=$4 parent=$5 migration=$6 run=$7 answer_file=$8 extra_file=$9
  local ports
  ports=$(node "$here/slots.ts" env "$slot")
  node -e '
    const [issue, slot, branch, title, parent, migration, run, answerFile, extraFile, worktree, tools, root, reportTo, ports] = process.argv.slice(1);
    const env = Object.fromEntries(ports.trim().split("\n").map((line) => line.split("=")));
    const read = (f) => (f ? require("fs").readFileSync(f, "utf8").trim() : undefined);
    console.log(JSON.stringify({
      worker: `fl-s${slot}-${issue}`, issue: Number(issue), title, ...(parent ? { parent: Number(parent) } : {}),
      slot: Number(slot), worktree, branch, proxyPort: Number(env.PROXY_PORT), nextPort: Number(env.PROXY_NEXT_PORT),
      postgresPort: Number(env.POSTGRES_PORT), tools, root, run, reportTo, migration: migration === "true",
      answer: read(answerFile), extra: read(extraFile),
    }));
  ' "$issue" "$slot" "$branch" "$title" "$parent" "$migration" "$run" "$answer_file" "$extra_file" "$(slot_dir "$slot")" "$here" "$root" "$report_to" "$ports" > "$run/values.json"
  node "$here/brief.ts" "$run/values.json" > "$run/brief.md"
}

# A worker loads only Playwright among MCP servers (user decision, #229): the repo's .mcp.json
# entry alone, passed through fleet's --mcp-config, which also sets --strict-mcp-config so no
# user-scope or claude.ai connector loads.
write_mcp_config() {
  node -e '
    const { mcpServers } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    if (!mcpServers?.playwright) { console.error("agent-run: no playwright server in " + process.argv[1]); process.exit(1); }
    console.log(JSON.stringify({ mcpServers: { playwright: mcpServers.playwright } }, null, 2));
  ' "$root/.mcp.json" > "$1/mcp.json"
}

# Spawns the worker and records it in the slot's state.
spawn() {
  local slot=$1 issue=$2 run=$3 worker="fl-s$1-$2" out id
  "$fleet" 2>&1 | grep -q -- '--mcp-config' || die "this fleet has no --mcp-config: workers must not start with every MCP server"
  write_mcp_config "$run"
  out=$("$fleet" spawn "$worker" "$(slot_dir "$slot")" --rc --report-to "$report_to" --board "$board" --model "$model" --mcp-config "$run/mcp.json" -f "$run/brief.md" 2>&1) || {
    echo "$out" > "$run/spawn.log"
    die "fleet spawn failed: $out"
  }
  echo "$out" > "$run/spawn.log"
  id=$(grep -oE 'id=[0-9a-f]+' <<<"$out" | cut -d= -f2)
  state set "$slot" "worker=$worker" "sessionId=$id" "run=$run" "log=$run/session.log" "startedAt=$(now)" outcome=running >/dev/null
  echo "$out"
}

# Saves the worker's session log into its run, if the worker is still there.
save_log() {
  local worker=$1 run=$2
  has_worker "$worker" && "$fleet" logs "$worker" 5000 > "$run/session.log" 2>&1 || true
}

start() {
  local issue=${1:-} slot=${2:-}; shift 2 || usage
  local branch='' extra_file='' dry=0
  while (($#)); do
    case $1 in
      --branch) branch=$2; shift 2 ;;
      --model) model=$2; shift 2 ;;
      --extra-file) extra_file=$2; shift 2 ;;
      --dry-run) dry=1; shift ;;
      *) usage ;;
    esac
  done
  [[ $issue =~ ^[0-9]+$ ]] || die "the issue is a number, not '$issue'" 2
  slot_dir "$slot" >/dev/null
  local current worker="fl-s$slot-$issue"
  current=$(state get "$slot")
  [[ $(field "$current" outcome) != running ]] || die "slot $slot is running $(field "$current" worker) on #$(field "$current" issue)"
  has_worker "$worker" && die "fleet session $worker already exists"
  local info title labels parent migration=false
  info=$(gh issue view "$issue" --repo "$repo" --json state,title,labels)
  [[ $(field "$info" state) == OPEN ]] || die "#$issue is not open"
  title=$(field "$info" title)
  labels=$(node -p 'JSON.parse(process.argv[1]).labels.map((l) => l.name).join(" ")' "$info")
  for blocked in agent:running needs-decision agent:failed; do
    [[ " $labels " != *" $blocked "* ]] || die "#$issue is labelled $blocked: use resume, or clear the label"
  done
  [[ " $labels " == *" migration "* ]] && migration=true
  parent=$(gh api "repos/$repo/issues/$issue" --jq '.parent_issue_url // ""' | sed -n 's|.*/issues/\([0-9]*\)$|\1|p')
  [[ -n $branch ]] || branch=$(branch_for "$issue" "$title")
  local run="$state_dir/runs/s$slot-$issue-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$run"
  if ((dry)); then
    write_brief "$issue" "$slot" "$branch" "$title" "$parent" "$migration" "$run" '' "$extra_file"
    cat "$run/brief.md"
    echo "--- dry run: brief at $run/brief.md; nothing assigned, labelled or spawned" >&2
    return
  fi
  if [[ $migration == true ]]; then
    bash "$here/migration.sh" claim "$slot" "$issue" || die "#$issue is labelled migration and the lock is held: it stays queued" 3
  fi
  echo "agent-run: assigning slot $slot to #$issue on $branch (log: $run/assign.log)"
  bash "$here/slot.sh" assign "$slot" "$issue" "$branch" > "$run/assign.log" 2>&1 || die "slot assign failed: see $run/assign.log"
  label "$issue" --add-label agent:running
  write_brief "$issue" "$slot" "$branch" "$title" "$parent" "$migration" "$run" '' "$extra_file"
  spawn "$slot" "$issue" "$run"
}

resume() {
  local slot=${1:-}; shift || usage
  local answer_file='' extra_file=''
  while (($#)); do
    case $1 in
      --answer-file) answer_file=$2; shift 2 ;;
      --extra-file) extra_file=$2; shift 2 ;;
      *) usage ;;
    esac
  done
  local current dir issue branch worker
  dir=$(slot_dir "$slot")
  current=$(state get "$slot")
  [[ -n $current ]] || die "slot $slot has no record to resume"
  issue=$(field "$current" issue)
  branch=$(field "$current" branch)
  worker="fl-s$slot-$issue"
  has_worker "$worker" && die "$worker is still there: stop it first (agent-run.sh stop $slot)"
  [[ -z $(git -C "$dir" status --porcelain) ]] || die "slot $slot's worktree has uncommitted changes"
  git -C "$dir" fetch --quiet origin
  [[ $(git -C "$dir" branch --show-current) == "$branch" ]] || git -C "$dir" switch --quiet "$branch"
  if git -C "$dir" rev-parse --verify --quiet "origin/$branch" >/dev/null; then
    git -C "$dir" merge --quiet --ff-only "origin/$branch" || die "$branch has diverged from origin/$branch: sort it out by hand"
  fi
  local info title parent migration=false run
  info=$(gh issue view "$issue" --repo "$repo" --json title,labels)
  title=$(field "$info" title)
  node -e 'process.exit(JSON.parse(process.argv[1]).labels.some((l) => l.name === "migration") ? 0 : 1)' "$info" && migration=true
  parent=$(gh api "repos/$repo/issues/$issue" --jq '.parent_issue_url // ""' | sed -n 's|.*/issues/\([0-9]*\)$|\1|p')
  run="$state_dir/runs/s$slot-$issue-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$run"
  bash "$here/slot.sh" up "$slot" > "$run/up.log" 2>&1 || die "slot up failed: see $run/up.log"
  label "$issue" --remove-label needs-decision --add-label agent:running
  write_brief "$issue" "$slot" "$branch" "$title" "$parent" "$migration" "$run" "$answer_file" "$extra_file"
  state set "$slot" endedAt= pr= >/dev/null 2>&1 || true
  spawn "$slot" "$issue" "$run"
}

stop() {
  local slot=${1:-} post=0
  [[ ${2:-} == --post-question ]] && post=1
  slot_dir "$slot" >/dev/null
  local current issue worker run
  current=$(state get "$slot")
  [[ -n $current ]] || die "slot $slot has no record"
  issue=$(field "$current" issue)
  worker=$(field "$current" worker)
  run=$(field "$current" run)
  save_log "$worker" "$run"
  has_worker "$worker" && "$fleet" stop "$worker" >/dev/null
  local outcome
  outcome=$(field "$current" outcome)
  if ((post)) && [[ -s $run/question.md ]]; then
    { echo "**Open question from worker $worker** (posted by agent-run.sh after the worker stopped; it resumes on \`$(field "$current" branch)\` with the answer):"; echo; cat "$run/question.md"; } |
      gh issue comment "$issue" --repo "$repo" --body-file - >/dev/null
    label "$issue" --add-label needs-decision
    outcome=needs-decision
  elif ((post)); then
    echo "agent-run: no $run/question.md to post" >&2
  fi
  label "$issue" --remove-label agent:running
  state set "$slot" "endedAt=$(now)" "outcome=${outcome:-failed}" >/dev/null
  echo "agent-run: stopped $worker (#$issue); log $run/session.log; outcome ${outcome:-failed}"
}

finish() {
  local slot=${1:-} give_up=0
  [[ ${2:-} == --give-up ]] && give_up=1
  slot_dir "$slot" >/dev/null
  local current issue worker run branch pr outcome
  current=$(state get "$slot")
  [[ -n $current ]] || die "slot $slot has no record"
  issue=$(field "$current" issue)
  worker=$(field "$current" worker)
  run=$(field "$current" run)
  branch=$(field "$current" branch)
  save_log "$worker" "$run"
  has_worker "$worker" && "$fleet" stop "$worker" >/dev/null
  pr=$(gh pr list --repo "$repo" --head "$branch" --state open --json number --jq '.[0].number // ""')
  if [[ -n $pr ]]; then
    if ! bash "$here/migration.sh" check "$slot"; then
      label "$issue" --remove-label agent:running --add-label needs-decision
      state set "$slot" "endedAt=$(now)" outcome=needs-decision "pr=$pr" >/dev/null
      die "PR #$pr changes migrations without the lock: labelled needs-decision" 4
    fi
    outcome=pr
    state set "$slot" "endedAt=$(now)" outcome=pr "pr=$pr" >/dev/null
  else
    outcome=failed
    state set "$slot" "endedAt=$(now)" outcome=failed >/dev/null
  fi
  label "$issue" --remove-label agent:running
  ((give_up)) && label "$issue" --add-label agent:failed
  echo "agent-run: #$issue in slot $slot: ${pr:+PR #$pr, }outcome $outcome$( ((give_up)) && echo ', labelled agent:failed'); log $run/session.log"
}

command=${1:-}
shift || true
case $command in
  start | resume | stop | finish) "$command" "$@" ;;
  *) usage ;;
esac
