# Sourced by the scripts: secrets come from the environment (ADR 0021), which is .env
# locally and GitHub secrets in CI. Variables already set win over the file.
if [[ -f .env ]]; then
  while IFS='=' read -r name value; do
    [[ $name =~ ^[A-Z_]+$ && -z ${!name:-} ]] && export "$name=$value"
  done < .env
fi
# Stop early, naming the first missing secret. (A message after `:?` would read as a password
# to a secret scanner, so the check is spelled out.)
for name in POSTGRES_PASSWORD APP_DB_PASSWORD EVENTS_DB_PASSWORD READONLY_DB_PASSWORD; do
  if [[ -z ${!name:-} ]]; then
    echo "$name is not set; run pnpm env:init" >&2
    return 1 2>/dev/null || exit 1
  fi
  export "$name"
done
