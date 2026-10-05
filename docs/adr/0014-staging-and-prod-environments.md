---
status: accepted
---
# Two environments: staging serves the demo, prod holds real data

Shearpath runs as two separate environments built from the same Compose file ([ADR 0008](0008-docker-everywhere-host-deferred.md)):

| | Staging | Prod |
|---|---|---|
| Runs | the `staging` branch | releases from `main` (tagged versions) |
| Purpose | the public demo, and testing before release | real use |
| Data | fictional demo data, seeded and resettable | real data, never seeded or reset |
| Database and volumes | its own | its own |
| Address | its own URL | its own URL |

We chose this so the demo and real data can never mix, and so every release has run on staging before it reaches prod. The environments match the git workflow: work merges to `staging`, and releases merge to `main`.

## Rules

- **One Compose file.** Environment-specific settings come only from environment files and secrets: database URL, public URL, demo mode on or off, seed allowed or not.
- **Seeding and reset are disabled in prod** by configuration, and the commands refuse to run there.
- **No shared database, volume or secret.** Both environments may share a machine while the host is deferred, but never data.
- **Migrations run on staging first.** A release reaches prod only after its migrations have run on staging. A person applies them to dev, then staging, then prod, testing after each ([ADR 0019](0019-manual-reversible-migrations-with-dbmate.md)).

## Considered options

- **One environment, demo mode as a flag.** Fewer moving parts, but demo resets and real data would live in one database.
- **Prod only, with the demo as a workspace inside it.** One deployment, but every demo bug or reset would run next to real data.

## Consequences

- Deploying staging means applying and testing its migrations, then building the `staging` branch and running the demo seed. Deploying prod means applying and testing its migrations, then building a tagged release. Neither deploy applies migrations by itself.
- Demo visitors inside staging are kept apart by workspace ([ADR 0015](0015-workspace-scoped-data.md)).
