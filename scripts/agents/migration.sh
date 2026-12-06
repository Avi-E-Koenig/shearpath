#!/usr/bin/env bash
# The single migration lock (#226, #229): at most one slot at a time writes migrations, because
# every migration PR rewrites db/schema.sql and db/required-migrations.txt. The lock is an owner
# file in the agents state dir, read and changed only under flock, so it outlives any one process
# and says who holds it. The merge-alone rule (#230's playbook) is the backstop.
#
#   migration.sh claim <slot> <issue>   take the lock for slot (again: fine); exit 3 if another slot holds it
#   migration.sh release <slot>         give it back; refused unless slot holds it (--force for a stale one)
#   migration.sh holder                 who holds it: "slot=N issue=M since=…", or nothing
#   migration.sh check <slot>           before the PR: exit 4 if the branch changes db/migrations/,
#                                       db/schema.sql or db/required-migrations.txt without the lock
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd -P)
state_dir=${SHEARPATH_AGENTS_STATE:-$HOME/.local/state/shearpath-agents}
mkdir -p "$state_dir"
owner="$state_dir/migration.owner"
lock="$state_dir/migration.lock"

die() { echo "migration: $1" >&2; exit "${2:-1}"; }
slot_of() { node "$here/slots.ts" env "$1" >/dev/null || exit 2; echo "$1"; }
holder_slot() { [[ -s $owner ]] && sed -n 's/^slot=\([0-9]*\) .*/\1/p' "$owner" || true; }

command=${1:-}
case $command in
  claim)
    slot=$(slot_of "${2:-}")
    issue=${3:-}
    [[ $issue =~ ^[0-9]+$ ]] || die "claim: the issue is a number, not '$issue'" 2
    exec 9>"$lock"
    flock 9
    held=$(holder_slot)
    if [[ -n $held && $held != "$slot" ]]; then
      die "held by $(cat "$owner"): slot $slot may not write migrations now" 3
    fi
    [[ $held == "$slot" ]] || echo "slot=$slot issue=$issue since=$(date -u +%FT%TZ)" > "$owner"
    echo "migration lock: $(cat "$owner")"
    ;;
  release)
    slot=$(slot_of "${2:-}")
    exec 9>"$lock"
    flock 9
    held=$(holder_slot)
    [[ -n $held ]] || { echo "migration lock: free"; exit 0; }
    [[ $held == "$slot" || ${3:-} == --force ]] || die "held by $(cat "$owner"), not slot $slot (--force to clear a stale lock)"
    rm -f "$owner"
    echo "migration lock: released (was slot $held)"
    ;;
  holder)
    exec 9>"$lock"
    flock --shared 9
    [[ -s $owner ]] && cat "$owner" || true
    ;;
  check)
    slot=$(slot_of "${2:-}")
    dir="$(dirname "$(git -C "$here" worktree list --porcelain | sed -n '1s/^worktree //p')")/shearpath-s$slot"
    [[ -d $dir ]] || die "slot $slot has no worktree"
    git -C "$dir" fetch --quiet origin staging
    changed=$(git -C "$dir" diff --name-only origin/staging...HEAD -- db/migrations db/schema.sql db/required-migrations.txt)
    if [[ -z $changed ]]; then
      echo "migration check: no migration changes"
      exit 0
    fi
    exec 9>"$lock"
    flock --shared 9
    if [[ $(holder_slot) == "$slot" ]]; then
      echo "migration check: changes migrations, and slot $slot holds the lock"
      exit 0
    fi
    die "the branch changes $(tr '\n' ' ' <<<"$changed")without the migration lock ($( [[ -s $owner ]] && cat "$owner" || echo free)): stop with needs-decision" 4
    ;;
  *)
    sed -n '7,12s/^#   /usage: /p' "$0" >&2
    exit 2
    ;;
esac
