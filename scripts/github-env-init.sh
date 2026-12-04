#!/usr/bin/env bash
# Sets up one deployed environment's secrets (ADR 0014, ADR 0021): `scripts/github-env-init.sh staging|prod`.
#
# - Keeps the environment's passwords in ~/.config/shearpath/<env>.env (mode 600, never in the
#   repo), adding a random value for any it lacks and keeping existing ones, like env:init.
# - Creates the GitHub environment and sets the service roles' passwords as its secrets, from that
#   file. GitHub secrets can't be read back, so the file is the copy the hosts and the cluster
#   bootstrap are provisioned from.
# - The superuser and migrator passwords stay in the file only: they belong to the person who
#   bootstraps and migrates, never to a workflow or a service (ADR 0020).
# - Sets the environment's non-secret variables.
# Safe to run again. Values never reach the command line or the output.
set -euo pipefail
cd "$(dirname "$0")/.."

env=${1:-}
case $env in
  staging) seed_allowed=true demo_mode=true ;;
  prod) seed_allowed=false demo_mode=false ;;
  *) echo "usage: $(basename "$0") staging|prod" >&2; exit 1 ;;
esac
repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

PERSON_ONLY=(POSTGRES_PASSWORD MIGRATOR_DB_PASSWORD)
SERVICES=(APP_DB_PASSWORD EVENTS_DB_PASSWORD SOLVER_DB_PASSWORD AUTH_DB_PASSWORD READONLY_DB_PASSWORD)

dir="${XDG_CONFIG_HOME:-$HOME/.config}/shearpath"
file="$dir/$env.env"
umask 077
mkdir -p "$dir"
touch "$file"
chmod 600 "$file"
if [[ -s $file && $(tail -c1 "$file") != '' ]]; then echo >> "$file"; fi
pw() { node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))"; }
added=()
for name in "${PERSON_ONLY[@]}" "${SERVICES[@]}"; do
  if ! grep -q "^$name=." "$file"; then
    echo "$name=$(pw)" >> "$file"
    added+=("$name")
  fi
done
if ((${#added[@]})); then echo "wrote new $env passwords to $file: ${added[*]}"; fi

gh api --method PUT "repos/$repo/environments/$env" --silent
for name in "${SERVICES[@]}"; do
  sed -n "s/^$name=//p" "$file" | head -1 | tr -d '\n' | gh secret set "$name" --env "$env" --repo "$repo"
done
gh variable set SHEARPATH_ENV --env "$env" --repo "$repo" --body "$env"
gh variable set SEED_ALLOWED --env "$env" --repo "$repo" --body "$seed_allowed"
# The api refuses to start in prod with it on (ADR 0022).
gh variable set DEMO_MODE --env "$env" --repo "$repo" --body "$demo_mode"
gh variable set SOLVER_CONCURRENCY --env "$env" --repo "$repo" --body 1
echo "GitHub environment $env: secrets ${SERVICES[*]}; variables SHEARPATH_ENV, SEED_ALLOWED, DEMO_MODE, SOLVER_CONCURRENCY"
echo "kept only in $file: ${PERSON_ONLY[*]}"
