#!/usr/bin/env bash
# The worker runner (#229): one ticket in one slot, worked by a `claude --bg` session through fleet
# (~/.claude/fleet/fleet), reporting to the orchestrator. README.md beside this file.
#
#   agent-run.sh start <issue> <slot> [--branch b] [--model m] [--extra-file f] [--force] [--dry-run]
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
# For checks/agent-run.test.ts only: a stand-in for slot.sh, so a test never assigns a real slot.
slot_sh=${SHEARPATH_AGENTS_SLOT_SH:-$here/slot.sh}
repo=${SHEARPATH_REPO:-Avi-E-Koenig/shearpath}
export SHEARPATH_AGENTS_STATE=$state_dir

die() { echo "agent-run: $1" >&2; exit "${2:-1}"; }
usage() { sed -n '5,15p' "$0" | sed 's/^# \{0,1\}/  /' >&2; exit 2; }
state() { node "$here/state.ts" "$@"; }
field() { node -e 'const v = JSON.parse(process.argv[1] || "{}")[process.argv[2]]; if (v !== undefined) console.log(v)' "${1:-}" "$2"; }
slot_dir() { node "$here/slots.ts" env "$1" >/dev/null || exit 2; echo "$workspace/shearpath-s$1"; }
label() { gh issue edit "$1" --repo "$repo" "${@:2}" >/dev/null; }
now() { date -u +%FT%TZ; }
lock_holder() { bash "$here/migration.sh" holder | sed -n 's/^slot=\([0-9]*\) .*/\1/p'; }

# Whether fleet lists a session by this name. Output is captured first: no pipe for pipefail to trip on.
has_worker() {
  local listing
  listing=$("$fleet" ls 2>/dev/null || true)
  awk -v name="$1" '$1 == name { found = 1 } END { exit !found }' <<<"$listing"
}

# Workers may load only Playwright, through fleet's --mcp-config (which adds --strict-mcp-config).
# Bare `fleet` prints its usage and exits 1, so its output is captured, never piped.
require_strict_mcp() {
  local help
  help=$("$fleet" 2>&1 || true)
  [[ $help == *--mcp-config* ]] || die "this fleet has no --mcp-config: workers must not start with every MCP server"
}

# A file given on the command line must be readable before anything changes.
require_file() { [[ -z $2 || -r $2 ]] || die "$1: can't read '$2'" 2; }

# On a failed start or resume, undo what it already did (the lock, the labels, the state), newest first.
# A command is added once its side effect has happened; a successful spawn clears the list.
undo=()
on_exit() {
  local status=$?
  if ((status != 0 && ${#undo[@]} > 0)); then
    echo "agent-run: failed (exit $status); undoing:" >&2
    for ((i = ${#undo[@]} - 1; i >= 0; i--)); do
      echo "  ${undo[i]}" >&2
      eval "${undo[i]}" >&2 || echo "  (that failed: do it by hand)" >&2
    done
  fi
}
trap on_exit EXIT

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

# Fills brief.md for this run into $run/brief.md, and the worker's MCP config into $run/mcp.json.
# Both are written before any side effect, so a bad value stops the run with nothing to undo.
prepare_run() {
  local issue=$1 slot=$2 branch=$3 title=$4 parent=$5 migration=$6 run=$7 answer_file=$8 extra_file=$9
  local ports
  ports=$(node "$here/slots.ts" env "$slot")
  node -e '
    const [issue, slot, branch, title, parent, migration, run, answerFile, extraFile, worktree, tools, root, main, reportTo, ports] = process.argv.slice(1);
    const env = Object.fromEntries(ports.trim().split("\n").map((line) => line.split("=")));
    const read = (f) => (f ? require("fs").readFileSync(f, "utf8").trim() : undefined);
    console.log(JSON.stringify({
      worker: `fl-s${slot}-${issue}`, issue: Number(issue), title, ...(parent ? { parent: Number(parent) } : {}),
      slot: Number(slot), worktree, branch, proxyPort: Number(env.PROXY_PORT), nextPort: Number(env.PROXY_NEXT_PORT),
      postgresPort: Number(env.POSTGRES_PORT), tools, root, main, run, reportTo, migration: migration === "true",
      answer: read(answerFile), extra: read(extraFile),
    }));
  ' "$issue" "$slot" "$branch" "$title" "$parent" "$migration" "$run" "$answer_file" "$extra_file" "$(slot_dir "$slot")" "$here" "$root" "$main" "$report_to" "$ports" > "$run/values.json"
  node "$here/brief.ts" "$run/values.json" > "$run/brief.md"
  node -e '
    const { mcpServers } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    if (!mcpServers?.playwright) { console.error("agent-run: no playwright server in " + process.argv[1]); process.exit(1); }
    console.log(JSON.stringify({ mcpServers: { playwright: mcpServers.playwright } }, null, 2));
  ' "$root/.mcp.json" > "$run/mcp.json"
}

# Takes the migration lock for a ticket labelled `migration`, or exits 3 (the ticket stays queued).
# A lock the slot already held before this run is left alone on failure.
claim_lock() {
  local slot=$1 issue=$2
  local held
  held=$(lock_holder)
  bash "$here/migration.sh" claim "$slot" "$issue" >&2 || die "#$issue is labelled migration and the lock is held: it stays queued" 3
  [[ $held == "$slot" ]] || undo+=("bash '$here/migration.sh' release $slot")
}

# Spawns the worker and records it in the slot's state. Once fleet has started it, nothing is undone.
spawn() {
  local slot=$1 issue=$2 run=$3 worker="fl-s$1-$2" out id
  out=$("$fleet" spawn "$worker" "$(slot_dir "$slot")" --rc --report-to "$report_to" --board "$board" --model "$model" --mcp-config "$run/mcp.json" -f "$run/brief.md" 2>&1) || {
    echo "$out" > "$run/spawn.log"
    die "fleet spawn failed: $out"
  }
  undo=()
  echo "$out" > "$run/spawn.log"
  id=$(grep -oE 'id=[0-9a-f]+' <<<"$out" | head -1 | cut -d= -f2 || true)
  [[ -n $id ]] || echo "agent-run: warning: no session id in fleet's output (see $run/spawn.log); the worker runs, the state has no sessionId" >&2
  state set "$slot" "worker=$worker" "sessionId=$id" "run=$run" "log=$run/session.log" "startedAt=$(now)" endedAt= pr= outcome=running >/dev/null
  echo "$out"
}

# Saves the worker's session log into its run, if the worker is still there.
save_log() {
  local worker=$1 run=$2
  if has_worker "$worker"; then "$fleet" logs "$worker" 5000 > "$run/session.log" 2>&1 || true; fi
}

# The issue's title, labels (space-separated) and parent number.
issue_info() {
  local info
  info=$(gh issue view "$1" --repo "$repo" --json state,title,labels)
  issue_state=$(field "$info" state)
  issue_title=$(field "$info" title)
  issue_labels=" $(node -p 'JSON.parse(process.argv[1]).labels.map((l) => l.name).join(" ")' "$info") "
  issue_parent=$(gh api "repos/$repo/issues/$1" --jq '.parent_issue_url // ""' | sed -n 's|.*/issues/\([0-9]*\)$|\1|p')
}

start() {
  local issue=${1:-} slot=${2:-}
  shift 2 || usage
  local branch='' extra_file='' dry=0 force=0
  while (($#)); do
    case $1 in
      --branch) branch=$2; shift 2 ;;
      --model) model=$2; shift 2 ;;
      --extra-file) extra_file=$2; shift 2 ;;
      --force) force=1; shift ;;
      --dry-run) dry=1; shift ;;
      *) usage ;;
    esac
  done
  # Everything is checked before anything changes.
  [[ $issue =~ ^[0-9]+$ ]] || die "the issue is a number, not '$issue'" 2
  slot_dir "$slot" >/dev/null
  require_file --extra-file "$extra_file"
  ((dry)) || require_strict_mcp
  local current worker="fl-s$slot-$issue"
  current=$(state get "$slot")
  case $(field "$current" outcome) in
    running) die "slot $slot is running $(field "$current" worker) on #$(field "$current" issue)" ;;
    needs-decision) ((force)) || die "slot $slot holds #$(field "$current" issue), waiting on a decision: resume it, or --force to give the slot to #$issue" ;;
  esac
  has_worker "$worker" && die "fleet session $worker already exists"
  issue_info "$issue"
  [[ $issue_state == OPEN ]] || die "#$issue is not open"
  for blocked in agent:running needs-decision agent:failed; do
    [[ $issue_labels != *" $blocked "* ]] || die "#$issue is labelled $blocked: use resume, or clear the label"
  done
  local migration=false
  [[ $issue_labels == *" migration "* ]] && migration=true
  [[ -n $branch ]] || branch=$(branch_for "$issue" "$issue_title")
  local run="$state_dir/runs/s$slot-$issue-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$run"
  prepare_run "$issue" "$slot" "$branch" "$issue_title" "$issue_parent" "$migration" "$run" '' "$extra_file"
  if ((dry)); then
    cat "$run/brief.md"
    echo "--- dry run: brief at $run/brief.md; nothing assigned, labelled or spawned" >&2
    return
  fi
  [[ $migration == true ]] && claim_lock "$slot" "$issue"
  echo "agent-run: assigning slot $slot to #$issue on $branch (log: $run/assign.log)"
  bash "$slot_sh" assign "$slot" "$issue" "$branch" > "$run/assign.log" 2>&1 || die "slot assign failed: see $run/assign.log"
  undo+=("node '$here/state.ts' set $slot run='$run' endedAt=$(now) outcome=failed >/dev/null")
  label "$issue" --add-label agent:running
  undo+=("gh issue edit $issue --repo '$repo' --remove-label agent:running >/dev/null")
  spawn "$slot" "$issue" "$run"
}

resume() {
  local slot=${1:-}
  shift || usage
  local answer_file='' extra_file=''
  while (($#)); do
    case $1 in
      --answer-file) answer_file=$2; shift 2 ;;
      --extra-file) extra_file=$2; shift 2 ;;
      *) usage ;;
    esac
  done
  local dir
  dir=$(slot_dir "$slot")
  require_file --answer-file "$answer_file"
  require_file --extra-file "$extra_file"
  require_strict_mcp
  local current issue branch worker
  current=$(state get "$slot")
  [[ -n $current ]] || die "slot $slot has no record to resume"
  issue=$(field "$current" issue)
  branch=$(field "$current" branch)
  worker="fl-s$slot-$issue"
  has_worker "$worker" && die "$worker is still there: stop it first (agent-run.sh stop $slot)"
  [[ -z $(git -C "$dir" status --porcelain) ]] || die "slot $slot's worktree has uncommitted changes"
  issue_info "$issue"
  [[ $issue_state == OPEN ]] || die "#$issue is not open"
  local migration=false run
  [[ $issue_labels == *" migration "* ]] && migration=true
  run="$state_dir/runs/s$slot-$issue-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$run"
  prepare_run "$issue" "$slot" "$branch" "$issue_title" "$issue_parent" "$migration" "$run" "$answer_file" "$extra_file"
  git -C "$dir" fetch --quiet origin
  [[ $(git -C "$dir" branch --show-current) == "$branch" ]] || git -C "$dir" switch --quiet "$branch"
  if git -C "$dir" rev-parse --verify --quiet "origin/$branch" >/dev/null; then
    git -C "$dir" merge --quiet --ff-only "origin/$branch" || die "$branch has diverged from origin/$branch: sort it out by hand"
  fi
  # The brief tells a migration ticket's worker it holds the lock: make it true, or stay queued.
  [[ $migration == true ]] && claim_lock "$slot" "$issue"
  bash "$slot_sh" up "$slot" > "$run/up.log" 2>&1 || die "slot up failed: see $run/up.log"
  if [[ $issue_labels == *" needs-decision "* ]]; then
    label "$issue" --remove-label needs-decision --add-label agent:running
    undo+=("gh issue edit $issue --repo '$repo' --remove-label agent:running --add-label needs-decision >/dev/null")
  else
    label "$issue" --add-label agent:running
    undo+=("gh issue edit $issue --repo '$repo' --remove-label agent:running >/dev/null")
  fi
  spawn "$slot" "$issue" "$run"
}

stop() {
  local slot=${1:-} post=0
  [[ ${2:-} == --post-question ]] && post=1
  slot_dir "$slot" >/dev/null
  local current issue worker run outcome
  current=$(state get "$slot")
  [[ -n $current ]] || die "slot $slot has no record"
  issue=$(field "$current" issue)
  worker=$(field "$current" worker)
  run=$(field "$current" run)
  save_log "$worker" "$run"
  if has_worker "$worker"; then "$fleet" stop "$worker" >/dev/null; fi
  # An open question keeps the slot for resume; anything else frees it for the next start.
  outcome=stopped
  [[ $(field "$current" outcome) == needs-decision ]] && outcome=needs-decision
  if ((post)) && [[ -s $run/question.md ]]; then
    { echo "**Open question from worker $worker** (posted by agent-run.sh after the worker stopped; it resumes on \`$(field "$current" branch)\` with the answer):"; echo; cat "$run/question.md"; } |
      gh issue comment "$issue" --repo "$repo" --body-file - >/dev/null
    label "$issue" --add-label needs-decision
    outcome=needs-decision
  elif ((post)); then
    echo "agent-run: no $run/question.md to post" >&2
  fi
  label "$issue" --remove-label agent:running
  state set "$slot" "endedAt=$(now)" "outcome=$outcome" >/dev/null
  echo "agent-run: stopped $worker (#$issue); log $run/session.log; outcome $outcome"
  [[ $(lock_holder) != "$slot" ]] || echo "agent-run: slot $slot still holds the migration lock (resume keeps it; release with migration.sh release $slot)"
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
  if has_worker "$worker"; then "$fleet" stop "$worker" >/dev/null; fi
  pr=$(gh pr list --repo "$repo" --head "$branch" --state open --json number --jq '.[0].number // ""')
  if [[ -n $pr ]] && ! bash "$here/migration.sh" check "$slot"; then
    label "$issue" --remove-label agent:running --add-label needs-decision
    state set "$slot" "endedAt=$(now)" outcome=needs-decision "pr=$pr" >/dev/null
    die "PR #$pr changes migrations without the lock: labelled needs-decision" 4
  fi
  if [[ -n $pr ]] && ((!give_up)); then
    outcome=pr
    state set "$slot" "endedAt=$(now)" outcome=pr "pr=$pr" >/dev/null
  else
    outcome=failed
    state set "$slot" "endedAt=$(now)" outcome=failed ${pr:+"pr=$pr"} >/dev/null
  fi
  label "$issue" --remove-label agent:running
  ((give_up)) && label "$issue" --add-label agent:failed
  # A PR keeps the lock until it merges; a run that ends without one gives it back.
  if [[ $outcome == failed && $(lock_holder) == "$slot" ]]; then bash "$here/migration.sh" release "$slot"; fi
  echo "agent-run: #$issue in slot $slot: ${pr:+PR #$pr, }outcome $outcome$( ((give_up)) && echo ', labelled agent:failed'); log $run/session.log"
}

command=${1:-}
shift || true
case $command in
  start | resume | stop | finish) "$command" "$@" ;;
  *) usage ;;
esac
