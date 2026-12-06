#!/usr/bin/env bash
# Demo-mode e2e (`pnpm test:e2e`): every spec, then the demo reset. Every demo test shares one demo
# workspace: the demo story finds its own orders by what is awaiting approval and revises the
# latest O-101 (#211), and the per-view specs each drive a view through a whole step of the story
# in it (a transfer table, an inbox, #213), so they run one at a time, never side by side. The
# reset runs even when a spec fails, so the next run starts from a fresh workspace instead of what
# the failure left. Extra arguments go to the spec run.
set -u
cd "$(dirname "$0")/.."
status=0
pnpm exec playwright test --project chromium --workers 1 --grep-invert "@live|@prod" "$@" || status=1
pnpm exec playwright test --project reset --no-deps || status=1
exit "$status"
