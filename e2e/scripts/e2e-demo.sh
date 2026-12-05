#!/usr/bin/env bash
# Demo-mode e2e (`pnpm test:e2e`): the Vue app's specs, then web-next's, then the demo reset.
# Every demo test shares one demo workspace, and the demo story finds its own orders by what is
# awaiting approval and revises the latest O-101, so the two projects run one after the other,
# never side by side (#211). web-next's specs each drive a view through a whole step of the story
# in that workspace (a transfer table, an inbox), so they run one at a time too (#213). The reset
# runs even when a spec fails, so the next run starts from a fresh workspace instead of what the
# failure left. Extra arguments go to both spec runs.
set -u
cd "$(dirname "$0")/.."
status=0
pnpm exec playwright test --project chromium --grep-invert "@live|@prod" "$@" || status=1
pnpm exec playwright test --project next --workers 1 --grep-invert "@live|@prod" "$@" || status=1
pnpm exec playwright test --project reset --no-deps || status=1
exit "$status"
