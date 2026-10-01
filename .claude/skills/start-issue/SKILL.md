---
name: start-issue
description: Open a GitHub issue (or take an existing one), create its linked branch from `staging`, and switch to it.
disable-model-invocation: true
---

# Start Issue

Turn a piece of work into a tracked issue plus its **linked branch** (GitHub's "Development" link), checked out and ready to commit on. The arguments are either a description of the work or an existing issue number (`#12` or `12`).

## Steps

1. **Check the working tree.** Run `git status --porcelain`. If it prints anything, stop and ask how to handle the changes (commit, stash, or carry them over); switching branches with them is the user's call. Done when the tree is clean or the user has decided.

2. **Get the issue.**
   - Existing number: `gh issue view <n> --json number,title,state,url`. If it is closed, stop and say so.
   - Otherwise draft a title and a short body from the arguments and the conversation, then create it: `gh issue create --title "..." --body "..."` (heredoc for the body). Add `--label` only for labels the user named. Do not ask for approval first; invoking the skill is the approval. If the arguments are too thin to write a title, ask for one sentence describing the work.

   Done when you hold the issue number and URL.

3. **Name the branch** `<type>/<short-description>`, following the repo's Conventional Commits types (`feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`): pick the type from the issue's content, and the description as 2–5 lowercase kebab-case words. Check that the name is free: `git ls-remote --heads origin <name>` and `git branch --list <name>` both print nothing. If either does, add a distinguishing word. Done when the name is free locally and on the remote.

4. **Create, link and switch:**

   ```bash
   gh issue develop <n> --base staging --name <name> --checkout
   ```

   This creates the branch on GitHub from `origin/staging`, links it to the issue, and checks it out locally. Never pass `--base main`.

5. **Verify.** All three must hold:
   - `git branch --show-current` prints `<name>`.
   - `gh issue develop --list <n>` lists `<name>`.
   - `git rev-parse --abbrev-ref @{u}` prints `origin/<name>`. If there is no upstream, run `git branch --set-upstream-to=origin/<name>`.

Report the issue URL and the branch name, one line each.
