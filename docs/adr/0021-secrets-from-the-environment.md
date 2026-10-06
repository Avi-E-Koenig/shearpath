---
status: accepted
---
# Secrets come only from the environment: GitHub secrets for CI and deploys, a generated `.env` locally

No credential appears in a committed file, not even a default for a throwaway local container. Code, scripts and Compose files read every password, token and key from environment variables, with no fallback value, and stop with a clear error when one is missing. We chose this after GitGuardian flagged the spike's local PostgreSQL password on PR #54. That one was harmless, but a rule with no exceptions is easier to keep than one that allows "harmless" defaults, and a scanner can't tell the two apart.

## Where the values live

- **CI and deploys:** GitHub Actions secrets, scoped to a GitHub environment (`staging`, `prod`; [ADR 0014](0014-staging-and-prod-environments.md)), so a workflow job only sees its own environment's values. A deploy job writes them into the host's environment file; the file is never committed. GitHub secrets can't be read back out, so the repository copy is the source and the host copy is written from it.
- **Local runs:** a gitignored `.env` with random values, written by an `env:init` script. It only ever adds: a secret the file lacks gets a new value, existing ones are kept, so a secret introduced later reaches a `.env` made before it. A committed `.env.example` lists the variable names with empty values. Nobody shares local passwords, because each machine makes its own.
- **Precedence:** a variable already set in the environment wins over `.env`, so CI and one-off overrides need no file.

## Consequences

- Each new secret is added everywhere it is read, in the same change: `.env.example`, the `env:init` script, the GitHub environments that need it, and every script or test setup that requires it. Turborepo tasks that read it list it in `passThroughEnv`, because Turborepo's strict mode hides undeclared variables from tasks.
- The migrator's credentials still never reach an app's environment ([ADR 0020](0020-database-roles-and-forced-rls.md)); only the person or job running migrations gets them.
- Local services bind to `127.0.0.1`, so a local database isn't reachable from the network whatever its password.
- A secret-scanner alert on a pull request is fixed in the code, even when the value is harmless, rather than only dismissed.
