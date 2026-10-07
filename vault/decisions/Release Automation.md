---
type: decision
status: accepted
release: A
updated: 2026-10-07
---
# Release Automation

- **Decision:** Accepted (2026-10-07, user). release-please opens its release PRs with a token from a dedicated GitHub App, `shearpath-release-bot`, instead of the default `GITHUB_TOKEN`. That way the required **Backend tests** check runs on release PRs too, and they merge without the admin bypass ([#74](https://github.com/Avi-E-Koenig/shearpath/issues/74), [#75](https://github.com/Avi-E-Koenig/shearpath/pull/75)).
- **Date:** 2026-10-07
- **Rationale:** GitHub doesn't start workflows for events created with `GITHUB_TOKEN`, so a release PR opened that way never gets the required check and stays blocked. An App token does trigger workflows. It isn't tied to a person's account and doesn't expire, unlike a fine-grained personal access token, the rejected alternative.
- **Affects:** [[Verification Gates]], [[Initial Technical Stack]]
- **Revisit when:** the repo moves to an organization, the App's private key leaks or is lost, or release-please is replaced.

## How a release flows

1. Finished work is squash-merged into `staging` through PRs, each one passing **Backend tests**.
2. A PR from `staging` into `main` is merged with a **merge commit** (`gh pr merge <N> --merge`), so each Conventional Commit reaches `main`'s history intact.
3. The push to `main` runs [release-please.yml](../../.github/workflows/release-please.yml):
   1. `actions/create-github-app-token@v3` creates a short-lived installation token for the App, which is revoked when the job ends.
   2. `googleapis/release-please-action@v5` uses that token to open or update the release PR, which bumps `version.txt`, `.release-please-manifest.json` and `CHANGELOG.md`.
4. Because the App opened it, the release PR runs **Backend tests** like any other PR. Merging it (with `--merge`) tags the version.
5. `main` is merged back into `staging` and pushed. This back-merge is the one push allowed to bypass the ruleset.

release-please only opens a release PR when `main` has a *user-facing* commit since the last release. With this repo's `changelog-sections`, those are `feat`, `fix`, `docs`, `refactor` and `perf`. `ci`, `test`, `build` and `chore` are hidden, so a release that contains only those produces no release PR.

## The GitHub App

| Setting | Value |
|---|---|
| Name | `shearpath-release-bot`, owned by the repo owner's personal account |
| Repository permissions | Contents: read and write; Pull requests: read and write; Metadata: read-only (automatic); everything else none |
| Webhook | Inactive. The App never receives events; it only issues tokens. |
| Installable on | Only the owner's account |
| Installed on | `Avi-E-Koenig/shearpath` only |

**Repository secrets** ([ADR 0021](../../docs/adr/0021-secrets-from-the-environment.md): credentials only from the environment):
- `RELEASE_APP_CLIENT_ID`: the App's Client ID. `create-github-app-token` v3 deprecates the numeric App ID in favor of the Client ID.
- `RELEASE_APP_PRIVATE_KEY`: the full PEM private key, stored straight from the downloaded `.pem` file. The file was deleted afterwards; GitHub keeps only the public half.

The owner's local `.env`, gitignored since #75, holds the App's ID, Client ID and key fingerprint for reference. It holds no secret material.

### Setting it up again

1. Create the App at <https://github.com/settings/apps/new> with the settings above.
2. On its settings page, generate a private key, which downloads a `.pem` file.
3. Use **Install App** to install it on the repo, choosing *Only select repositories*.
4. Store both secrets:
   `gh secret set RELEASE_APP_CLIENT_ID --body "<client id>"` and `gh secret set RELEASE_APP_PRIVATE_KEY < key.pem`. Then delete the `.pem` file.

**To rotate the key:** generate a new private key, update `RELEASE_APP_PRIVATE_KEY`, then delete the old key in the App settings.

## What was done (2026-10-06 to 2026-10-07)

- **Problem found:** v0.1.5's release PR (#73) showed "no checks reported" and was merged by admin bypass. This was filed as #74.
- **App and secrets:** created the App, installed it on the repo and stored the two secrets.
- **Workflow:** #75 added the token step to `release-please.yml` and gitignored `.env`.
- **First release attempt:** #77 was squash-merged by mistake. `main` received a single `chore:` commit, so release-please found nothing user-facing and opened no release PR. The App token itself was created successfully, which confirmed the secrets and installation.
- **Retry:** back-merged `main` into `staging`, then opened #78 from `staging` into `main`. It carried #75 and #76 again with no file changes, and was merged with a merge commit.
- **Verified:** release-please opened #79 (v0.1.6) as `app/shearpath-release-bot`. **Backend tests** ran on it without anyone touching it and passed, and it merged without the bypass. #74 closed.
- **Node 24:** #80 moved the action from `release-please-action@v4` to `@v5`, because v4 targets the deprecated Node 20 runtime. It takes effect from the next release.

## Pitfalls met

- **Release merges use `--merge`.** A squash collapses the release into one commit with the PR's title, which hides every `feat`/`fix`/`docs` from release-please.
- **Secret names can't start with `GITHUB_`.** GitHub reserves the prefix, hence `RELEASE_APP_*`.
- **A client secret isn't a private key.** The client secret is for OAuth user flows and can't mint installation tokens.
- **The fingerprint isn't the key.** The `SHA256:…` value shown in the App settings identifies a key; only the downloaded `.pem` file is usable.
- **`Closes #N` waits for `main`.** GitHub closes issues only when the PR reaches the default branch, so issues fixed in `staging` close at release time.
- **actionlint flags `client-id` wrongly.** Its built-in list of the action's inputs predates `client-id` (added in create-github-app-token v3.1.0), so it reports the input as unknown. The action's real `action.yml` defines it.
- **The App's installations can't be listed with a normal user token.** `gh api /user/installations` returns 403 for `gh`'s token. Check the installation at <https://github.com/settings/installations> instead.

## Related
- [[Verification Gates]]
- [[Initial Technical Stack]]
- [CLAUDE.md, git workflow](../../CLAUDE.md)
