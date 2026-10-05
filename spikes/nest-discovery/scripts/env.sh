# Sourced by the scripts: secrets come from the environment (ADR 0021), which is .env
# locally and GitHub secrets in CI. Variables already set win over the file.
if [[ -f .env ]]; then
  while IFS='=' read -r name value; do
    [[ $name =~ ^[A-Z_]+$ && -z ${!name:-} ]] && export "$name=$value"
  done < .env
fi
: "${POSTGRES_PASSWORD:?run pnpm env:init}" "${APP_DB_PASSWORD:?run pnpm env:init}" "${EVENTS_DB_PASSWORD:?run pnpm env:init}" "${READONLY_DB_PASSWORD:?run pnpm env:init}"
export POSTGRES_PASSWORD APP_DB_PASSWORD EVENTS_DB_PASSWORD READONLY_DB_PASSWORD
