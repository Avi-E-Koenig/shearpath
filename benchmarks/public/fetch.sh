#!/usr/bin/env bash
# Fetch PackingSolver's public rectangle benchmarks at the pinned commit (used since issue #26, step 4).
# Only data/rectangle is checked out; it lands in .data/ next to this script (git-ignored).
set -euo pipefail
COMMIT=43e3071eb34a06451f9823452b581f77d537359e
DEST="$(dirname "$0")/.data/packingsolver"
if [ -d "$DEST/data/rectangle" ]; then echo "already fetched: $DEST"; exit 0; fi
git clone --quiet --filter=blob:none --no-checkout https://github.com/fontanf/packingsolver.git "$DEST"
git -C "$DEST" sparse-checkout set data/rectangle
git -C "$DEST" checkout --quiet "$COMMIT"
echo "fetched to $DEST"
