#!/usr/bin/env bash
# Agent slots on HOME-AEK (#227; README.md beside this file). Slot N is a worktree beside the main
# checkout (shearpath-sN) with a stack of its own: Compose project shearpath-sN, its own .env,
# Postgres volume, demo workspace and ports (scripts/agents/slots.ts). The user's demo stack, Compose
# project shearpath from the main checkout, is never touched: every Compose command here first
# checks that it resolves to the slot's own project.
#
#   slot.sh up <slot>                       worktree (made on first use), .env, stack up, smoke
#   slot.sh down <slot> [--volumes]         stop the slot's stack; --volumes drops its database
#   slot.sh reset <slot>                    a fresh database: drop the slot's volume, then up
#   slot.sh assign <slot> <issue> <branch>  a fresh branch from origin/staging, then reset
#   slot.sh status                          each slot's issue, branch, ports and stack health
#   slot.sh run <slot> -- <command…>        a command in the slot's worktree, with its ports
#   slot.sh env <slot>                      the slot's variables, as export lines
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd -P)
main=$(git -C "$here" worktree list --porcelain | sed -n '1s/^worktree //p')
workspace=$(dirname "$main")
state_dir=${SHEARPATH_AGENTS_STATE:-$HOME/.local/state/shearpath-agents}

die() { echo "slot: $*" >&2; exit 1; }
usage() { sed -n '8,14s/^#   /usage: /p' "$0" >&2; exit 2; }

# Loads slot $1: exports its variables, and sets slot, dir and the ports.
load() {
  local lines name value
  lines=$(node "$here/slots.ts" env "${1:-}") || exit 2
  while IFS='=' read -r name value; do export "$name=$value"; done <<<"$lines"
  slot=$1
  dir="$workspace/shearpath-s$slot"
}

# Compose in the slot's worktree, after checking that it resolves to the slot's own project.
compose() {
  local project
  project=$(cd "$dir" && docker compose config --format json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).name))')
  [[ $project == "$COMPOSE_PROJECT_NAME" ]] || die "$dir resolves to Compose project '$project', not $COMPOSE_PROJECT_NAME: refusing"
  (cd "$dir" && docker compose "$@")
}

ensure_worktree() {
  if [[ ! -d $dir ]]; then
    git -C "$main" fetch --quiet origin staging
    git -C "$main" worktree add --quiet --detach "$dir" origin/staging
    echo "slot $slot: new worktree $dir at origin/staging"
  fi
  [[ -f $dir/scripts/agents/slots.ts || -f $dir/package.json ]] || die "$dir is not a checkout"
  write_env
  (cd "$dir" && pnpm install --frozen-lockfile --silent)
}

# A real file, never a link: the main checkout's .env, then the slot's project and ports.
write_env() {
  local source="$main/.env"
  [[ -f $source ]] || die "no .env in the main checkout ($main): run pnpm env:init there"
  (
    umask 077
    grep -vE '^(COMPOSE_PROJECT_NAME|PROXY_PORT|PROXY_NEXT_PORT|POSTGRES_PORT)=' "$source" > "$dir/.env.slot"
    echo "# slot $slot (scripts/agents/slot.sh): its own Compose project and ports" >> "$dir/.env.slot"
    node "$here/slots.ts" env "$slot" >> "$dir/.env.slot"
  )
  rm -f "$dir/.env"
  mv "$dir/.env.slot" "$dir/.env"
}

up() {
  ensure_worktree
  compose version >/dev/null
  (cd "$dir" && bash scripts/stack-smoke.sh)
}

down() {
  [[ -d $dir ]] || die "slot $slot has no worktree"
  local flags=(--remove-orphans)
  [[ ${1:-} == --volumes ]] && flags+=(--volumes)
  compose down "${flags[@]}"
}

reset() {
  [[ -d $dir ]] && [[ -f $dir/.env ]] && compose down --remove-orphans --volumes
  up
}

assign() {
  local issue=${1:-} branch=${2:-}
  [[ $issue =~ ^[0-9]+$ ]] || die "assign: the issue is a number, not '$issue'"
  git check-ref-format --branch "$branch" >/dev/null 2>&1 || die "assign: '$branch' is not a branch name"
  [[ $branch != staging && $branch != main ]] || die "assign: a slot never works on $branch"
  if [[ -d $dir ]]; then
    # Nothing in the slot may be lost: no changes, and no commits that aren't on the remote.
    [[ -z $(git -C "$dir" status --porcelain) ]] || die "slot $slot's worktree has uncommitted changes: push or discard them first"
    [[ -z $(git -C "$dir" rev-list HEAD --not --remotes | head -1) ]] || die "slot $slot's branch has commits not on the remote: push them first"
  fi
  if git -C "$main" show-ref --verify --quiet "refs/heads/$branch"; then
    [[ -z $(git -C "$main" rev-list "$branch" --not --remotes | head -1) ]] || die "branch $branch has commits not on the remote: refusing to reset it"
  fi
  git -C "$main" fetch --quiet origin staging
  [[ -d $dir ]] || git -C "$main" worktree add --quiet --detach "$dir" origin/staging
  git -C "$dir" switch --quiet --force-create "$branch" --no-track origin/staging
  mkdir -p "$state_dir"
  printf '{"slot":%d,"issue":%d,"branch":"%s","assignedAt":"%s"}\n' "$slot" "$issue" "$branch" "$(date -u +%FT%TZ)" > "$state_dir/slot-$slot.json"
  echo "slot $slot: #$issue on $branch, from origin/staging $(git -C "$dir" rev-parse --short HEAD)"
  reset
}

status() {
  local s state issue branch health ps total healthy
  printf '%-5s %-6s %-36s %-17s %s\n' SLOT ISSUE BRANCH PORTS STACK
  for s in $(node "$here/slots.ts" list); do
    load "$s"
    state="$state_dir/slot-$s.json"
    issue=$([[ -f $state ]] && node -p "'#' + JSON.parse(require('fs').readFileSync('$state', 'utf8')).issue" || echo -)
    if [[ -d $dir ]]; then
      branch=$(git -C "$dir" branch --show-current)
      [[ -n $branch ]] || branch="(detached $(git -C "$dir" rev-parse --short HEAD))"
    else
      branch='(no worktree)'
    fi
    ps=$(docker compose -p "$COMPOSE_PROJECT_NAME" ps --format '{{.Health}}' 2>/dev/null || true)
    total=$(grep -c . <<<"$ps" || true)
    healthy=$(grep -c '^healthy$' <<<"$ps" || true)
    if ((total == 0)); then
      health=down
    elif [[ $(curl --silent --max-time 3 "http://127.0.0.1:$PROXY_PORT/api/v1/health") == '{"status":"ok"}' ]]; then
      health="up, $healthy/$total healthy, api ok"
    else
      health="$healthy/$total healthy, api not answering"
    fi
    printf '%-5s %-6s %-36s %-17s %s\n' "$s" "$issue" "$branch" "$PROXY_PORT/$PROXY_NEXT_PORT/$POSTGRES_PORT" "$health"
  done
}

command=${1:-}
shift || true
case $command in
  up | reset) load "${1:-}"; "$command" ;;
  down) load "${1:-}"; down "${2:-}" ;;
  assign) load "${1:-}"; assign "${2:-}" "${3:-}" ;;
  status) status ;;
  env)
    load "${1:-}"
    node "$here/slots.ts" env "$slot" | sed 's/^/export /'
    ;;
  run)
    load "${1:-}"
    shift
    [[ ${1:-} == -- ]] && shift
    (($#)) || usage
    [[ -d $dir ]] || die "slot $slot has no worktree: run slot.sh up $slot first"
    compose version >/dev/null
    cd "$dir"
    exec "$@"
    ;;
  *) usage ;;
esac
