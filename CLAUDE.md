## Git workflow

- `main` is the default branch, holds released versions, and only changes through pull requests. `staging` collects finished work. Never commit directly to either.
- Work on a short-lived branch from `staging` named `<type>/<short-description>` (for example `feat/transfer-ledger`), then open a PR into `staging` (pass `--base staging`; PRs default to `main`) and squash-merge it.
- Every PR into `staging` or `main` must pass the **Backend tests** check (`.github/workflows/ci.yml`, required by the "Require backend tests" ruleset) before it can merge. Repository admins can bypass that ruleset; use the bypass only for the post-release back-merge push below, never to merge a red PR.
- Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `build:`, `ci:`, `chore:`. Mark breaking changes with `!` (`feat!:`). The squash-merge uses the PR title, so the title must follow the convention.
- To release, open a PR from `staging` into `main` and merge it with a merge commit (not squash), so each change keeps its own message. release-please then opens a release PR on `main` that bumps `version.txt` and updates `CHANGELOG.md`; merging it tags the version (`v0.1.0`, …). Afterwards, merge `main` back into `staging` (`git switch staging && git pull && git merge origin/main && git push`) so the release commit reaches staging; this back-merge is the one allowed direct push to `staging`.
- Versions follow SemVer. While below 1.0.0, `feat` bumps the patch version and breaking changes bump the minor version.

## Browser checks

On any issue that changes what the browser shows (`apps/web-next`, or an API response the web app renders):

- Run the stack (`pnpm stack:smoke`) and open `http://127.0.0.1:8420` in a browser with the Playwright MCP tools while you work. Check the change in a screenshot and read the console for errors. The `playwright` server is in `.mcp.json` (headless Chromium, output in `e2e/mcp-output/`); if it reports its browser missing, run `npx @playwright/mcp@0.0.85 install-browser chrome-for-testing` once.
- Add or update a Playwright test in `e2e/tests/` for the behavior, and run `pnpm test:e2e` against the stack.
- Put a screenshot or the `pnpm test:e2e` output in the PR's Evidence section.

## Knowledge vault

`vault/` is an Obsidian vault for project context. Start at `vault/_index.md`. Use Title Case filenames and `[[wikilinks]]` for links between notes, and link every new note from `_index.md` or an index note. To add material, drop it in `vault/inbox/` and run `/vault-ingest`.

## Agent skills

### Issue tracker

GitHub Issues on Avi-E-Koenig/shearpath via the `gh` CLI; external PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `GLOSSARY-MAP.md` at the root links one glossary per context (in `docs/contexts/` until code exists); system-wide ADRs in `docs/adr/`. See `docs/agents/domain.md`.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
