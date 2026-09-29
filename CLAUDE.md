## Knowledge vault

`vault/` is an Obsidian vault for project context. Start at `vault/_index.md`. Use Title Case filenames and `[[wikilinks]]` for links between notes, and link every new note from `_index.md` or an index note. To add material, drop it in `vault/inbox/` and run `/vault-ingest`.

## Agent skills

### Issue tracker

GitHub Issues on Avi-E-Koenig/shearpath via the `gh` CLI; external PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `CONTEXT-MAP.md` at the root points to one `CONTEXT.md` per subsystem; system-wide ADRs in `docs/adr/`. See `docs/agents/domain.md`.
